// Replacing a base's recorded scopes with the scope files as they are now: what the new plan drops, adds and changes.
import type { Change } from "../diff.ts";
import { agentsOf, containersOf } from "../nest/names.ts";
import { claims, parseScopes, type Scope } from "../scopes.ts";

/** One pending change whose claiming agents differ between the recorded plan and the new one; empty means CREEP. */
export type ClaimShift = { file: string; path: string; before: string[]; after: string[] };

export type Replan = { dropped: string[]; added: string[]; changed: string[]; shifts: ClaimShift[]; recordedReads: boolean };

interface ReplanOptions {
  /** The scope files as they are now, by file name. */
  current: Record<string, string>;
  /** The structural changes since the base, as check sees them. */
  pending: Change[];
}

interface ReplanLinesOptions {
  /** The base as printed: its first 12 characters. */
  base: string;
  /** How many times this base's scopes have been replaced, this time included; at least 1. */
  count: number;
}

interface CompareOptions {
  right: string;
}

interface SameListOptions {
  right: string[];
}

interface ClaimingOptions {
  change: Change;
  scopes: Scope[];
}

/**
 * Diffs the recorded scope files against `options.current` and re-runs `pending` against both sides. Agents are
 * compared by name and by their full file set (file name and text); unparseable files claim nothing, so when the
 * recorded files do not parse every pending change is a shift with an empty before side, and `recordedReads` says whether they parsed.
 */
export function replanOf(recorded: Record<string, string>, options: ReplanOptions): Replan {
  const recordedReads = parseScopes(recorded).ok;
  const recordedKeys = keysByAgent(recorded);
  const currentKeys = keysByAgent(options.current);
  const dropped = [...recordedKeys.keys()].filter((agent) => !currentKeys.has(agent));
  const added = [...currentKeys.keys()].filter((agent) => !recordedKeys.has(agent));
  const changed = [...recordedKeys.keys()].filter((agent) => {
    const currentKey = currentKeys.get(agent);
    return currentKey !== undefined && currentKey !== recordedKeys.get(agent);
  });
  const recordedLeaves = leafScopesOf(recorded);
  const currentLeaves = leafScopesOf(options.current);
  const shifts: ClaimShift[] = [];
  for (const change of options.pending) {
    const before = agentsClaiming({ change, scopes: recordedLeaves });
    const after = agentsClaiming({ change, scopes: currentLeaves });
    if (!recordedReads || !sameList(before, { right: after })) shifts.push({ file: change.file, path: change.path, before, after });
  }
  shifts.sort((left, right) => compareText(left.file, { right: right.file }) || compareText(left.path, { right: right.path }));
  return {
    dropped: sortedCopy(dropped),
    added: sortedCopy(added),
    changed: sortedCopy(changed),
    shifts,
    recordedReads,
  };
}

/**
 * The `start --replan` report for `replan`: a header line, then either one line per shift or the no-change line.
 * Agents print as given; an empty before side reads `unreadable` when the recorded files did not parse.
 */
export function replanLines(replan: Replan, options: ReplanLinesOptions): string[] {
  const none = { empty: "none" };
  const header = `scopes replaced on base ${options.base} (replan ${options.count}): dropped ${joined(replan.dropped, none)}; added ${joined(replan.added, none)}; changed ${joined(replan.changed, none)}`;
  if (replan.shifts.length === 0) return [header, "no pending change changes its claim"];
  const lines = [header];
  const unclaimedBefore = { empty: replan.recordedReads ? "CREEP" : "unreadable" };
  const unclaimedAfter = { empty: "CREEP" };
  for (const shift of replan.shifts) {
    lines.push(`  ${shift.file}::${shift.path}: ${joined(shift.before, unclaimedBefore)} -> ${joined(shift.after, unclaimedAfter)}`);
  }
  return lines;
}

/** Agent name to a key of its scope files (names and texts, sorted by name); two agents share a key only when identical. */
function keysByAgent(files: Record<string, string>): Map<string, string> {
  const byAgent = new Map<string, Array<[string, string]>>();
  const sorted = Object.entries(files).sort(([left], [right]) => compareText(left, { right }));
  for (const [fileName, text] of sorted) {
    const [agent] = agentsOf({ [fileName]: text });
    if (agent === undefined) continue;
    const list = byAgent.get(agent) ?? [];
    list.push([fileName, text]);
    byAgent.set(agent, list);
  }
  const keys = new Map<string, string>();
  for (const [agent, list] of byAgent) keys.set(agent, JSON.stringify(list));
  return keys;
}

/** The scopes of parseable files, less those of agents that hold another agent. Unparseable files give none. */
function leafScopesOf(files: Record<string, string>): Scope[] {
  const parsed = parseScopes(files);
  if (!parsed.ok) return [];
  const containers = containersOf(agentsOf(files));
  return parsed.scopes.filter((scope) => !containers.has(scope.agent));
}

/** The claiming agents for one change, sorted. */
function agentsClaiming(options: ClaimingOptions): string[] {
  return claims(options.change, options.scopes).agents.sort((left, right) => compareText(left, { right }));
}

function sameList(left: string[], options: SameListOptions): boolean {
  return left.length === options.right.length && left.every((agent, index) => agent === options.right[index]);
}

function sortedCopy(items: string[]): string[] {
  return [...items].sort((left, right) => compareText(left, { right }));
}

interface JoinedOptions {
  empty: string;
}

function joined(agents: string[], options: JoinedOptions): string {
  return agents.length > 0 ? agents.join(", ") : options.empty;
}

/** Code-unit order. */
function compareText(left: string, options: CompareOptions): number {
  if (left === options.right) return 0;
  return left < options.right ? -1 : 1;
}
