// What a moved HEAD means for a recorded base: what check would still report on it, and what a layer on it may claim.
import { type Change, isMember } from "../diff.ts";
import { agentsOf, containersOf } from "../nest/names.ts";
import { claims, parseScopes } from "../scopes.ts";
import type { Scope } from "../scopes.ts";
import type { Refusal } from "./layer.ts";

/** The rows check would report against a base: every structural change, and the CREEP ones among them. */
export interface Unreported {
  changes: number;
  /** Undefined when the recorded scope files do not parse, so no claim can be judged. */
  creep: number | undefined;
}

interface UnreportedOptions {
  /** The base's recorded scope files, file name -> text, as in its scopes.json. */
  recorded: Record<string, string>;
}

interface CreepClaimsOptions {
  /** The base's recorded scope files, file name -> text. */
  recorded: Record<string, string>;
  /** The scope files as they are now, file name -> text. */
  current: Record<string, string>;
}

interface LeafScopesOptions {
  files: Record<string, string>;
}

interface RowOptions {
  file: string;
  path: string;
}

interface CompareTextOptions {
  other: string;
}

/** One CREEP row check would report, and why no scope allows it. */
export interface CreepRow {
  change: Change;
  why: string;
}

/** The CREEP rows check would report against `recorded`, a member left out when its top-level row is one; undefined when `recorded` does not parse. */
export function creepRowsOf(changes: Change[], options: UnreportedOptions): CreepRow[] | undefined {
  const leaves = leafScopesOf({ files: options.recorded });
  if (leaves === undefined) return undefined;
  const creep: CreepRow[] = [];
  for (const change of changes) {
    if (change.type === "cosmetic") continue;
    const { agents, why } = claims(change, leaves);
    if (agents.length === 0) creep.push({ change, why });
  }
  const topRows = creep.filter(({ change }) => !isMember(change));
  const creepTops = new Set(topRows.map(({ change }) => rowKey({ file: change.file, path: change.path })));
  return creep.filter(({ change }) => !isMember(change) || !creepTops.has(rowKey({ file: change.file, path: change.top })));
}

interface AbsorbedOptions extends UnreportedOptions {
  /** Every change since the base, which is what check reports. */
  sinceBase: Change[];
}

/** The CREEP rows among the branch's own changes that check reports now and would not once the base moves over them. */
export function absorbedCreep(own: Change[], options: AbsorbedOptions): CreepRow[] | undefined {
  const reported = new Set<string>();
  for (const change of options.sinceBase) if (change.type !== "cosmetic") for (const key of endsOf(change)) reported.add(key);
  return creepRowsOf(own, options)?.filter(({ change }) => endsOf(change).some((key) => reported.has(key)));
}

/** The top-level entity a change is in, at its place now and, for a rename or move, at its old one. */
function endsOf(change: Change): string[] {
  const now = rowKey({ file: change.file, path: change.top });
  if (change.oldPath === undefined) return [now];
  return [now, rowKey({ file: change.oldFile ?? change.file, path: change.oldTop ?? change.top })];
}

/**
 * Counts the structural changes and the CREEP rows check would report against `recorded`. Cosmetic changes are never
 * counted, and a CREEP member row is left out when its top-level row in the same file is CREEP too. `creep` is
 * undefined when `recorded` does not parse, since no claim can be judged then.
 */
export function unreportedOf(changes: Change[], options: UnreportedOptions): Unreported {
  const structural = changes.filter((change) => change.type !== "cosmetic");
  return { changes: structural.length, creep: creepRowsOf(changes, options)?.length };
}

/**
 * Refusals for the agents of `current` that would claim a CREEP change against `recorded`, one per agent, sorted by
 * agent. Each names that agent's first such change, in file then path order. Returns [] when either side does not parse,
 * since the layer rules already refuse unreadable scopes.
 */
export function creepClaims(pending: Change[], options: CreepClaimsOptions): Refusal[] {
  const recordedLeaves = leafScopesOf({ files: options.recorded });
  const currentLeaves = leafScopesOf({ files: options.current });
  if (recordedLeaves === undefined || currentLeaves === undefined) return [];
  const candidates = pending.filter((change) => change.type !== "cosmetic");
  candidates.sort((a, b) => compareText(a.file, { other: b.file }) || compareText(a.path, { other: b.path }));
  const firstByAgent = new Map<string, Change>();
  for (const change of candidates) {
    if (claims(change, recordedLeaves).agents.length > 0) continue;
    for (const agent of claims(change, currentLeaves).agents) {
      if (!firstByAgent.has(agent)) firstByAgent.set(agent, change);
    }
  }
  const entries = [...firstByAgent];
  entries.sort((a, b) => compareText(a[0], { other: b[0] }));
  const refusals: Refusal[] = [];
  for (const [agent, change] of entries) {
    refusals.push({ agent, why: `claims ${change.file}::${change.path}, which the recorded scopes leave CREEP` });
  }
  return refusals;
}

// The scopes of the agents that hold no other agent; undefined when a file does not parse.
function leafScopesOf(options: LeafScopesOptions): Scope[] | undefined {
  const parsed = parseScopes(options.files);
  if (!parsed.ok) return undefined;
  const containers = containersOf(agentsOf(options.files));
  return parsed.scopes.filter((scope) => !containers.has(scope.agent));
}

function rowKey(options: RowOptions): string {
  return JSON.stringify([options.file, options.path]);
}

// Plain code-unit comparison: -1, 0 or 1.
function compareText(text: string, options: CompareTextOptions): number {
  if (text === options.other) return 0;
  return text < options.other ? -1 : 1;
}
