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

export interface TierInput {
  file: string;
  changes: Change[];
  /** The why of a file with no hunks, given when it has none (binary, rename, mode or empty). */
  note?: string;
}

export interface TierOptions {
  policy: TierPolicy;
}

/**
 * A path the policy names wins (high, then low, then mid): a plain glob of the tier matches it and no `!` glob does. Otherwise, when `note` is given
 * (a file with no hunks: binary, rename, mode or empty), low with that note. Otherwise: high when an exported signature changed,
 * an exported entity went away or moved, or a suppression comment was added; low when only formatting or
 * comments changed; mid for the rest.
 */
export function tierOf(input: TierInput, options: TierOptions): Tiered {
  for (const tier of ["high", "low", "mid"] satisfies Tier[]) {
    const rule = options.policy[tier];
    if (rule.exclusions.some((pattern) => pattern.test(input.file))) continue;
    const glob = rule.globs.find((_, index) => rule.patterns[index].test(input.file));
    if (glob !== undefined) return { tier, why: `path matches ${glob}` };
  }
  if (input.note !== undefined) return { tier: "low", why: input.note };
  const structural = input.changes.filter((change) => change.type !== "cosmetic");
  const signature = structural.find((change) => change.exported && change.type !== "added" && (change.headerChanged || change.type !== "modified"));
  if (signature) return { tier: "high", why: `${signature.path}: exported, ${signature.type === "modified" ? "declaration changed" : signature.type}` };
  const suppressed = structural.find((change) => change.newSuppressions.length > 0);
  if (suppressed) return { tier: "high", why: `${suppressed.path}: new suppression` };
  if (structural.length === 0) return { tier: "low", why: input.changes.length > 0 ? "formatting or comments only" : "outside every entity" };
  return { tier: "mid", why: "code changed" };
}
