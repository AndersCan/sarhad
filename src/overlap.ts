// Static scope check, before any agent runs: two agents who may change the same thing is a planning bug.
import { addPrefixes } from "./grant/add.ts";
import type { Scope } from "./scopes.ts";
import { isAncestorAgent } from "./nest/names.ts";

export type Finding = { level: "ERROR" | "WARN"; file?: string; glob?: string; agents: string[]; message: string };

interface Allowed {
  agent: string;
  any: boolean;
  /** Starts of the new names it may add here: `""` for `add: true` or `append`, else each add pattern's prefix. */
  adds: Set<string>;
  edit: Set<string>;
}

export interface ScopeCheck {
  scopes: Scope[];
  files: string[]; // tracked files, repo-root relative
}

/** Each agent's scopes for one file, merged: several globs of one agent may match it. */
function allowedOn(file: string, options: Pick<ScopeCheck, "scopes">): Allowed[] {
  const { scopes } = options;
  const byAgent = new Map<string, Allowed>();
  for (const scope of scopes) {
    if (!scope.re.test(file)) continue;
    const allowed = byAgent.get(scope.agent) ?? { agent: scope.agent, any: false, adds: new Set<string>(), edit: new Set<string>() };
    allowed.any ||= scope.rule.any;
    for (const prefix of addPrefixes(scope.rule)) allowed.adds.add(prefix);
    for (const name of scope.rule.edit) allowed.edit.add(name);
    byAgent.set(scope.agent, allowed);
  }
  return [...byAgent.values()];
}

interface Pair {
  first: Allowed;
  second: Allowed;
}

function pairFinding(file: string, pair: Pair): Finding | undefined {
  const { first, second } = pair;
  const agents = [first.agent, second.agent];
  if (first.any || second.any) {
    const [wide, other] = first.any ? [first, second] : [second, first];
    return { level: "ERROR", file, agents, message: `${wide.agent}'s any scope overlaps ${other.agent}'s` };
  }
  const shared: string[] = [];
  for (const name of first.edit) if (second.edit.has(name)) shared.push(name);
  const names = shared.join(", ");
  if (shared.length > 0) return { level: "ERROR", file, agents, message: `${first.agent} and ${second.agent} both edit ${names}` };
  // A new name belongs to the longest add pattern it starts with, so only an equal start can give two agents one name.
  if ([...first.adds].some((prefix) => second.adds.has(prefix))) return { level: "WARN", file, agents, message: `${first.agent} and ${second.agent} may both add here; new names may collide` };
  return undefined;
}

interface IsPlannedFileOptions {
  files: string[];
}

/**
 * An exact path (no `*` or `?`) whose folder holds tracked files is a file still to be created, as a plan names it.
 * Its folder missing, or a glob that matches nothing, is more likely a typo.
 */
function isPlannedFile(glob: string, options: IsPlannedFileOptions): boolean {
  if (/[*?\\]/.test(glob) || glob.endsWith("/")) return false;
  if (options.files.some((file) => file.startsWith(glob + "/"))) return false;
  const slash = glob.lastIndexOf("/");
  // A root-level path has no folder to check, and a typo of a tracked root file is likelier than a new one.
  if (slash < 0) return false;
  const folder = glob.slice(0, slash) + "/";
  return options.files.some((file) => file.startsWith(folder));
}

interface PairFindingsOptions {
  scopes: Scope[];
}

/** Every pair of agents whose scopes cover this path: one finding per pair that conflicts. */
function pairFindings(file: string, options: PairFindingsOptions): Finding[] {
  const allowed = allowedOn(file, options);
  const findings: Finding[] = [];
  for (const [index, first] of allowed.entries()) {
    for (const second of allowed.slice(index + 1)) {
      const nested = isAncestorAgent(first.agent, { of: second.agent }) || isAncestorAgent(second.agent, { of: first.agent });
      if (nested) continue;
      const finding = pairFinding(file, { first, second });
      if (finding) findings.push(finding);
    }
  }
  return findings;
}

/** Findings for every tracked file two agents' scopes share, then for every glob that matches no tracked file. */
export function scopeFindings(check: ScopeCheck): Finding[] {
  const { scopes, files } = check;
  const findings: Finding[] = [];
  const matched = new Set<Scope>();
  for (const file of files) {
    for (const scope of scopes) if (scope.re.test(file)) matched.add(scope);
    findings.push(...pairFindings(file, { scopes }));
  }
  // A planned file is not tracked yet, so the loop above never sees it: check its pairs the same way, and an exact path another agent's glob also covers.
  const planned = new Set<string>();
  for (const scope of scopes) {
    if (matched.has(scope)) continue;
    const shared = !/[*?]/.test(scope.glob) && scopes.some((other) => other.agent !== scope.agent && other.re.test(scope.glob));
    if (shared || isPlannedFile(scope.glob, { files })) planned.add(scope.glob);
  }
  for (const file of planned) findings.push(...pairFindings(file, { scopes }));
  for (const scope of scopes) {
    if (matched.has(scope) || isPlannedFile(scope.glob, { files })) continue;
    findings.push({ level: "WARN", glob: scope.glob, agents: [scope.agent], message: `${scope.agent}'s glob ${scope.glob} matches no tracked file` });
  }
  return findings;
}
