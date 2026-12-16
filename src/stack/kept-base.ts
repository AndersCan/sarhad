// What a moved HEAD means for a recorded base: what check would still report on it, and what a layer on it may claim.
import type { Change } from "../diff.ts";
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

/**
 * Counts the structural changes and the CREEP rows check would report against `recorded`. Cosmetic changes are never
 * counted, and a CREEP member row is left out when its top-level row in the same file is CREEP too. `creep` is
 * undefined when `recorded` does not parse, since no claim can be judged then.
 */
export function unreportedOf(changes: Change[], options: UnreportedOptions): Unreported {
  const structural = changes.filter((change) => change.type !== "cosmetic");
  const leaves = leafScopesOf({ files: options.recorded });
  if (leaves === undefined) return { changes: structural.length, creep: undefined };
  const creep = structural.filter((change) => claims(change, leaves).agents.length === 0);
  const topRows = creep.filter((change) => !isMember(change));
  const creepTops = new Set(topRows.map((change) => rowKey({ file: change.file, path: change.path })));
  const reported = creep.filter((change) => !isMember(change) || !creepTops.has(rowKey({ file: change.file, path: change.top })));
  return { changes: structural.length, creep: reported.length };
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

function isMember(change: Change): boolean {
  return change.path.includes("::");
}

function rowKey(options: RowOptions): string {
  return JSON.stringify([options.file, options.path]);
}

// Plain code-unit comparison: -1, 0 or 1.
function compareText(text: string, options: CompareTextOptions): number {
  if (text === options.other) return 0;
  return text < options.other ? -1 : 1;
}
