// Static scope check, before any agent runs: two agents who may change the same thing is a planning bug.
import { addNamesOf, addPrefixes } from "./grant/add.ts";
import { isAncestorAgent } from "./nest/names.ts";
import type { Scope } from "./scopes.ts";
import { holdsWholeFile, unparsedMessage } from "./grant/unparsed.ts";

export type Finding = { level: "ERROR" | "WARN"; file?: string; glob?: string; agents: string[]; message: string };

interface Allowed {
  agent: string;
  any: boolean;
  /** Starts of the new names it may add here: `""` for `add: true` or `append`, else each add pattern's prefix. */
  adds: Set<string>;
  /** Exact new names it may add here, from `add: ["<name>"]`. */
  names: Set<string>;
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
    const allowed = byAgent.get(scope.agent) ?? { agent: scope.agent, any: false, adds: new Set<string>(), names: new Set<string>(), edit: new Set<string>() };
    allowed.any ||= scope.rule.any;
    for (const prefix of addPrefixes(scope.rule)) allowed.adds.add(prefix);
    for (const name of addNamesOf(scope.rule)) allowed.names.add(name);
    for (const name of scope.rule.edit) allowed.edit.add(name);
    byAgent.set(scope.agent, allowed);
  }
  return [...byAgent.values()];
}

interface Pair {
  first: Allowed;
  second: Allowed;
}

/**
 * Whether two agents may both add one new name: they list the same exact name, or they share an add start. An exact
 * name outranks every prefix, so an exact name that another agent's prefix starts never collides with it.
 */
function sharesNewName(first: Allowed, second: Allowed): boolean {
  for (const name of first.names) if (second.names.has(name)) return true;
  return [...first.adds].some((prefix) => second.adds.has(prefix));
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
  // A new name belongs to the longest add pattern or exact name it matches, so only a shared or overlapping start can give two agents one name.
  if (sharesNewName(first, second)) return { level: "WARN", file, agents, message: `${first.agent} and ${second.agent} may both add here; new names may collide` };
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

interface IsPlannedFolderGlobOptions {
  files: string[];
}

/**
 * A glob on a folder no tracked file is under yet, inside a folder that holds tracked files, is a folder a planner
 * may expect an agent to create. A one-segment folder, or one inside a folder with no tracked files, is likelier a typo such as `scr/**`.
 */
function isPlannedFolderGlob(glob: string, options: IsPlannedFolderGlobOptions): boolean {
  if (!/[*?]/.test(glob)) return false;
  const segments = glob.split("/");
  const wildcard = segments.findIndex((segment) => /[*?]/.test(segment));
  const folderSegments = segments.slice(0, wildcard);
  if (folderSegments.length < 2) return false;
  const parentSegments = folderSegments.slice(0, -1);
  const folder = folderSegments.join("/") + "/";
  const parent = parentSegments.join("/") + "/";
  if (options.files.includes(folderSegments.join("/"))) return false;
  const folderHasFiles = options.files.some((file) => file.startsWith(folder));
  if (folderHasFiles) return false;
  return options.files.some((file) => file.startsWith(parent));
}

/**
 * One sample path a planned folder glob stands for: each `**` becomes `x`, then each remaining `*` or `?`.
 * Pairs are checked on this one path only, so two planned folder globs that overlap on other paths are not compared.
 */
function sampleFolderPath(glob: string): string {
  return glob.replace(/\*\*/g, "x").replace(/[*?]/g, "x");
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

/**
 * One WARN per distinct edit name with a `*` in it: edit names are exact, so such a name matches nothing.
 * A test case's title may hold a `*`, so its name is not warned.
 */
function starredEditFindings(scope: Scope): Finding[] {
  const findings: Finding[] = [];
  for (const name of new Set(scope.rule.edit)) {
    if (!name.includes("*") || isTestName(name)) continue;
    findings.push({
      level: "WARN",
      glob: scope.glob,
      agents: [scope.agent],
      message: `${scope.agent}'s edit name "${name}" has a *; edit names are exact, not globs (a test case is "test <title>", or "describe <suite> > test <title>" inside a describe)`,
    });
  }
  return findings;
}

/** Whether an edit name is a test case's exact name, whose title may hold a `*` or a `::`. */
function isTestName(name: string): boolean {
  return name.startsWith("test ") || name.startsWith("describe ");
}

/** One WARN per distinct edit name with a `::` in it: it names a member, and `edit` names only top-level entities, so it matches nothing. */
function memberEditFindings(scope: Scope): Finding[] {
  const findings: Finding[] = [];
  for (const name of new Set(scope.rule.edit)) {
    if (!name.includes("::") || isTestName(name)) continue;
    const [top] = name.split("::");
    findings.push({
      level: "WARN",
      glob: scope.glob,
      agents: [scope.agent],
      message: `${scope.agent}'s edit name "${name}" has a ::, so it matches nothing; edit names a top-level entity, members included: write "${top}"`,
    });
  }
  return findings;
}

/** What is wrong with a scope's own names, whatever the other scopes hold. */
function nameFindings(scope: Scope, options: ScopeCheck): Finding[] {
  const tracked = options.files.filter((file) => scope.re.test(file));
  const covered = tracked.length === 0 && isPlannedFile(scope.glob, options) ? [scope.glob] : tracked;
  const held = options.scopes.filter((other) => other.agent === scope.agent && holdsWholeFile(other.rule));
  // Another entry of the same agent may allow the edit this one does not.
  const refused = covered.filter((file) => !held.some((other) => other.re.test(file)));
  const message = unparsedMessage(scope, { covered: refused, tracked: new Set(tracked) });
  // The advice for a `*` or a `::` is a better name, and here no name matches.
  if (message !== undefined) return [{ level: "WARN", glob: scope.glob, agents: [scope.agent], message }];
  return [...starredEditFindings(scope), ...memberEditFindings(scope)];
}

/** Findings for every edit name that can match nothing, then every tracked file two agents' scopes share, then every glob that matches no tracked file. */
export function scopeFindings(check: ScopeCheck): Finding[] {
  const { scopes, files } = check;
  const findings: Finding[] = [];
  for (const scope of scopes) findings.push(...nameFindings(scope, check));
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
    if (isPlannedFolderGlob(scope.glob, { files })) planned.add(sampleFolderPath(scope.glob));
  }
  for (const file of planned) findings.push(...pairFindings(file, { scopes }));
  for (const scope of scopes) {
    if (matched.has(scope)) continue;
    const plannedGlob = isPlannedFile(scope.glob, { files }) || isPlannedFolderGlob(scope.glob, { files });
    if (plannedGlob) continue;
    findings.push({ level: "WARN", glob: scope.glob, agents: [scope.agent], message: `${scope.agent}'s glob ${scope.glob} matches no tracked file` });
  }
  return findings;
}
