// A child agent's scopes must stay inside its parent's: a child can only be granted what the parent's scopes cover.
import type { Finding } from "../overlap.ts";
import { grantsSomething, type Scope } from "../scopes.ts";
type Rule = Scope["rule"];
import { nameFindings, parentOf } from "../nest/names.ts";

interface GrantOptions {
  agents: string[];
  scopes: Scope[];
}


/** True when child glob `child` lies inside the parent scope's glob. */
function globInside(child: string, parent: Scope): boolean {
  if (child === parent.glob || parent.glob === "**") return true;
  if (parent.glob.endsWith("/**")) return child.startsWith(parent.glob.slice(0, -2));
  if (/[*?]/.test(child)) return false;
  return parent.re.test(child);
}

interface RuleOptions {
  parent: Rule;
}

/** Whether one parent rule alone grants the child rule. Rules are never combined across parent scopes. */
function ruleGranted(child: Rule, options: RuleOptions): boolean {
  const { parent } = options;
  if (parent.any) return true;
  if (child.any) return false;
  if (child.append) return parent.append || parent.add;
  if (child.add && !parent.add) return false;
  return child.edit.every((name) => parent.edit.includes(name));
}

interface IsGrantedOptions {
  containing: Scope[];
}

/**
 * A rightless child glob is granted when some parent glob covers it. A child glob with rights is granted when one
 * covering parent scope grants its whole rule.
 */
function isGranted(child: Scope, options: IsGrantedOptions): boolean {
  const { containing } = options;
  if (!grantsSomething(child)) return containing.length > 0;
  return containing.some((parent) => ruleGranted(child.rule, { parent: parent.rule }));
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
    if (!isGranted(childScope, { containing })) outside.push(childScope.glob);
  }
  return outside;
}

/** Name-tree findings, then one ERROR per child glob that reaches outside its parent. */
export function nestFindings(options: GrantOptions): Finding[] {
  const findings = nameFindings(options.agents);
  for (const child of options.agents) {
    const parent = parentOf(child);
    if (parent === undefined || !options.agents.includes(parent)) continue;
    for (const glob of outsideGlobs(child, options)) {
      findings.push({ level: "ERROR", agents: [child, parent], message: `${child} reaches outside ${parent}: ${glob}` });
    }
  }
  return findings;
}
