// A child agent's scopes must stay inside its parent's: a child can only be granted what the parent's scopes cover.
import { addGranted, addNamesOf, addPrefixes, type AddRule } from "./add.ts";
import type { Finding } from "../overlap.ts";
import { grantsSomething, type Scope } from "../scopes.ts";
import { globsOverlap } from "./glob-overlap.ts";
type Rule = Scope["rule"];
import { isAncestorAgent, nameFindings, parentOf } from "../nest/names.ts";

interface GrantOptions {
  agents: string[];
  scopes: Scope[];
}


interface SegmentsInsideOptions {
  parent: string;
}

/**
 * True when wildcard child glob `child` matches only paths the parent glob `parent` matches, segment by segment (no `**` in child).
 * A child segment is covered by the same text, or by a parent `<prefix>*` segment (prefix free of `*` and `?`) the child segment starts with.
 */
function segmentsInside(child: string, options: SegmentsInsideOptions): boolean {
  if (child.includes("**")) return false;
  const childSegs = child.split("/");
  const parentSegs = options.parent.split("/");
  if (childSegs.length !== parentSegs.length) return false;
  return childSegs.every((seg, i) => {
    const parentSeg = parentSegs[i];
    if (seg === parentSeg) return true;
    if (!parentSeg.endsWith("*")) return false;
    const prefix = parentSeg.slice(0, -1);
    return !/[*?]/.test(prefix) && seg.startsWith(prefix);
  });
}

/** True when child glob `child` lies inside the parent scope's glob. */
function globInside(child: string, parent: Scope): boolean {
  if (child === parent.glob || parent.glob === "**") return true;
  if (parent.glob.endsWith("/**")) return child.startsWith(parent.glob.slice(0, -2));
  if (/[*?]/.test(child)) return segmentsInside(child, { parent: parent.glob });
  return parent.re.test(child);
}

interface RuleOptions {
  parent: Rule;
}

/** Whether one parent rule alone grants the child rule. Rules are never combined across parent scopes. */
export function ruleGranted(child: Rule, options: RuleOptions): boolean {
  const { parent } = options;
  if (parent.any) return true;
  if (child.any) return false;
  if (!addGranted(child, { parent })) return false;
  return child.edit.every((name) => parent.edit.includes(name));
}

interface IsGrantedOptions {
  containing: Scope[];
  scopes: Scope[];
}

interface LongestPrefixOptions {
  prefixes: string[];
}

/** The longest prefix in `options.prefixes` that `name` starts with; `""` when none does. */
function longestPrefix(name: string, options: LongestPrefixOptions): string {
  let best = "";
  for (const prefix of options.prefixes) {
    if (name.startsWith(prefix) && prefix.length > best.length) best = prefix;
  }
  return best;
}

interface OwnsAddPrefixesOptions {
  parent: Scope;
  scopes: Scope[];
}

/**
 * Whether a covering parent scope keeps the child's add prefixes to itself. A name start `namePrefix` belongs to the
 * parent scope whose add prefix `ownerPrefix` is its longest. A scope outside the parent's line (not an ancestor,
 * descendant, or the parent) whose glob overlaps the child's, and which owns a longer prefix of `namePrefix`, takes
 * names the parent never owned.
 */
function ownsAddPrefixes(child: Scope, options: OwnsAddPrefixesOptions): boolean {
  const { parent, scopes } = options;
  const parentPrefixes = addPrefixes(parent.rule);
  for (const namePrefix of child.rule.addPrefixes ?? []) {
    const ownerPrefix = longestPrefix(namePrefix, { prefixes: parentPrefixes });
    const rival = scopes.some((scope) => {
      if (scope.agent === parent.agent) return false;
      if (isAncestorAgent(scope.agent, { of: parent.agent })) return false;
      if (isAncestorAgent(parent.agent, { of: scope.agent })) return false;
      if (!globsOverlap(scope.glob, child.glob)) return false;
      return addPrefixes(scope.rule).some((prefix) => namePrefix.startsWith(prefix) && prefix.length > ownerPrefix.length);
    });
    if (rival) return false;
  }
  for (const name of addNamesOf(child.rule)) {
    const ownerRank = nameRank(parent.rule, { name });
    const rival = scopes.some((scope) => {
      if (scope.agent === parent.agent) return false;
      if (isAncestorAgent(scope.agent, { of: parent.agent })) return false;
      if (isAncestorAgent(parent.agent, { of: scope.agent })) return false;
      if (!globsOverlap(scope.glob, child.glob)) return false;
      return nameRank(scope.rule, { name }) > ownerRank;
    });
    if (rival) return false;
  }
  return true;
}

interface NameRankOptions {
  name: string;
}

/** How strongly a rule claims `name` as a new name, ranked as scopes.ts ranks it; -1 when the rule may add no such name. */
function nameRank(rule: AddRule, options: NameRankOptions): number {
  let rank = -1;
  for (const prefix of addPrefixes(rule)) if (options.name.startsWith(prefix)) rank = Math.max(rank, prefix.length);
  if (addNamesOf(rule).includes(options.name)) rank = Math.max(rank, options.name.length + 1);
  return rank;
}

/**
 * A rightless child glob is granted when some parent glob covers it. A child glob with rights is granted when one
 * covering parent scope grants its whole rule.
 */
function isGranted(child: Scope, options: IsGrantedOptions): boolean {
  const { containing, scopes } = options;
  if (!grantsSomething(child)) return containing.length > 0;
  return containing.some(
    (parent) => ruleGranted(child.rule, { parent: parent.rule }) && ownsAddPrefixes(child, { parent, scopes }),
  );
}

/** The child's globs, in scope order, that reach outside its parent. Empty for a top-level agent or one whose parent has no scope file. */
export function outsideGlobs(child: string, options: GrantOptions): string[] {
  const parent = parentOf(child);
  if (parent === undefined || !options.agents.includes(parent)) return [];
  const parentScopes = options.scopes.filter((scope) => scope.agent === parent);
  const outside: string[] = [];
  for (const childScope of options.scopes) {
    if (childScope.agent !== child) continue;
    const containing = parentScopes.filter((parentScope) => globInside(childScope.glob, parentScope));
    if (!isGranted(childScope, { containing, scopes: options.scopes })) outside.push(childScope.glob);
  }
  return outside;
}

/** Name-tree findings, then one ERROR per child glob that reaches outside its parent. */
export function nestFindings(options: GrantOptions): Finding[] {
  const findings = nameFindings(options.agents);
  for (const child of options.agents) {
    const parent = parentOf(child);
    if (parent === undefined) continue;
    for (const glob of outsideGlobs(child, options)) {
      findings.push({ level: "ERROR", agents: [child, parent], message: `${child} reaches outside ${parent}: ${glob}` });
    }
  }
  return findings;
}
