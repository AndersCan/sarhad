// Review tiers: how much care a changed piece of code needs, and what the reviewer is told to do with it.
import { parse } from "yaml";
import type { Change } from "../diff.ts";
import { globRe } from "../scopes.ts";
import type { Tier } from "./pack.ts";

export interface TierRule {
  globs: string[];
  patterns: RegExp[];
  /** The `!` globs, compiled without their `!`: a path any of them matches is not in the tier. */
  exclusions: RegExp[];
  note?: string;
}

export type TierPolicy = Record<Tier, TierRule>;

export type ParsedPolicy = { ok: true; policy: TierPolicy } | { ok: false; message: string };

export const TIERS: Tier[] = ["high", "mid", "low"];

export const EMPTY_POLICY: TierPolicy = {
  high: { globs: [], patterns: [], exclusions: [] },
  mid: { globs: [], patterns: [], exclusions: [] },
  low: { globs: [], patterns: [], exclusions: [] },
};

/**
 * `high:`, `mid:` and `low:`, each optional, each with optional `paths` (globs, as in .scopes; one starting with `!`
 * takes paths away from the tier) and `note` (the instruction a chunk of that tier carries). Anything else is refused,
 * so a typo does not pass silently.
 */
export function parseTierPolicy(text: string, options: { fileName: string }): ParsedPolicy {
  const { fileName } = options;
  let document: unknown;
  try {
    document = parse(text) ?? {};
  } catch (error: unknown) {
    const reason = error instanceof Error ? error.message.split("\n")[0] : String(error);
    return { ok: false, message: `${fileName}: ${reason}` };
  }
  if (!isRecord(document)) return { ok: false, message: `${fileName}: expected a map of high, mid and low` };
  const policy: TierPolicy = structuredClone(EMPTY_POLICY);
  for (const [key, value] of Object.entries(document)) {
    const tier = TIERS.find((name) => name === key);
    if (!tier) return { ok: false, message: `${fileName}: unknown tier "${key}" (use high, mid or low)` };
    const rule = parseRule(value, { fileName, tier });
    if (!rule.ok) return rule;
    policy[tier] = rule.rule;
  }
  return { ok: true, policy };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

type ParsedRule = { ok: true; rule: TierRule } | { ok: false; message: string };

function parseRule(value: unknown, options: { fileName: string; tier: Tier }): ParsedRule {
  const where = `${options.fileName}: ${options.tier}`;
  if (value === null || value === undefined) return { ok: true, rule: { globs: [], patterns: [], exclusions: [] } };
  if (!isRecord(value)) return { ok: false, message: `${where}: expected paths and note` };
  const unknown = Object.keys(value).find((key) => key !== "paths" && key !== "note");
  if (unknown !== undefined) return { ok: false, message: `${where}: unknown key "${unknown}" (use paths and note)` };
  const { paths = [], note } = value;
  if (!Array.isArray(paths) || !paths.every((path) => typeof path === "string")) return { ok: false, message: `${where}: paths must be a list of globs` };
  if (note !== undefined && typeof note !== "string") return { ok: false, message: `${where}: note must be text` };
  const globs: string[] = [];
  const patterns: RegExp[] = [];
  const exclusions: RegExp[] = [];
  for (const path of paths) {
    const excluded = path.startsWith("!");
    const glob = excluded ? path.slice(1) : path;
    if (glob === "") return { ok: false, message: `${where}: glob "${path}": ! must be followed by a glob` };
    const compiled = globRe({ glob, fileName: options.fileName });
    if (!compiled.ok) return { ok: false, message: `${where}: glob "${path}": ** must be a whole path segment (use * inside a name)` };
    if (excluded) {
      exclusions.push(compiled.re);
    } else {
      globs.push(glob);
      patterns.push(compiled.re);
    }
  }
  if (globs.length === 0 && exclusions.length > 0) return { ok: false, message: `${where}: paths has only ! globs, so it matches nothing (add a glob for the paths to keep)` };
  return { ok: true, rule: { globs, patterns, exclusions, ...(note === undefined ? {} : { note: note.trim() }) } };
}

export interface Tiered {
  tier: Tier;
  why: string;
}

export interface PolicyOptions {
  policy: TierPolicy;
}

/** The tier the policy names for a path (high, then low, then mid), or undefined when no glob names it. */
export function policyTierOf(file: string, options: PolicyOptions): Tiered | undefined {
  for (const tier of ["high", "low", "mid"] satisfies Tier[]) {
    const rule = options.policy[tier];
    if (rule.exclusions.some((pattern) => pattern.test(file))) continue;
    const glob = rule.globs.find((_, index) => rule.patterns[index].test(file));
    if (glob !== undefined) return { tier, why: `path matches ${glob}` };
  }
  return undefined;
}

const EXPORT_STATEMENT = /\bexport\s*(?:type\s+)?(\{[^}]*\}|\*(?:\s+as\s+\w+)?)(?:\s*from\s*(['"])([^'"]+)\2)?/g;

function signatureHow(type: Change["type"]): string {
  switch (type) {
    case "modified": return "declaration changed";
    case "added": return "new";
    default: return type;
  }
}

/** The `source|name` keys of every export statement in a `<top-level>` text; `*` stands for a star export. */
function exportKeys(text: string | undefined): Set<string> {
  const keys = new Set<string>();
  for (const match of text?.matchAll(EXPORT_STATEMENT) ?? []) {
    const source = match[3] ?? "";
    const list = match[1].startsWith("{") ? match[1].slice(1, -1) : match[1];
    const parts = list.split(",");
    for (const part of parts) {
      const name = part.trim();
      if (name !== "") keys.add(`${source}|${name}`);
    }
  }
  return keys;
}

/** How a top-level change alters its export statements: a name exported only after is added, one exported only before is removed. */
function reExportChangeOf(change: Change): "added" | "removed" | undefined {
  if (change.path !== "<top-level>") return undefined;
  const before = exportKeys(change.before?.text);
  const after = exportKeys(change.after?.text);
  if ([...after].some((key) => !before.has(key))) return "added";
  if ([...before].some((key) => !after.has(key))) return "removed";
  return undefined;
}

/**
 * A path the policy names wins (high, then low, then mid): a plain glob of the tier matches it and no `!` glob does. Otherwise: high when an exported signature changed,
 * an exported entity went away, moved or appeared, an export statement gained or lost a name, or a suppression comment was added; low when only formatting or
 * comments changed; mid for the rest.
 */
export function tierOf(input: { file: string; changes: Change[] }, options: { policy: TierPolicy }): Tiered {
  const named = policyTierOf(input.file, options);
  if (named) return named;
  const structural = input.changes.filter((change) => change.type !== "cosmetic");
  const signature = structural.find((change) => change.exported && (change.headerChanged || change.type !== "modified"));
  if (signature) return { tier: "high", why: `${signature.path}: exported, ${signatureHow(signature.type)}` };
  for (const change of structural) {
    const how = reExportChangeOf(change);
    if (how) return { tier: "high", why: `${change.file}: re-exports ${how}` };
  }
  const suppressed = structural.find((change) => change.newSuppressions.length > 0);
  if (suppressed) return { tier: "high", why: `${suppressed.path}: new suppression` };
  if (structural.length === 0) return { tier: "low", why: input.changes.length > 0 ? "formatting or comments only" : "outside every entity" };
  return { tier: "mid", why: "code changed" };
}
