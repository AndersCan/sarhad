// The scope of an orchestrator: everything the agents below it may change, and nothing more.
import type { ScopeRule } from "../implement/scope.ts";

/** One scope that grants what every scope in `scopes` grants, file by file, so each of them nests inside it. The input is never changed. */
export function mergeScopes(scopes: Record<string, ScopeRule>[]): Record<string, ScopeRule> {
  const rulesByFile = new Map<string, ScopeRule[]>();
  for (const scope of scopes) {
    for (const [file, rule] of Object.entries(scope)) {
      rulesByFile.set(file, [...(rulesByFile.get(file) ?? []), rule]);
    }
  }
  const merged: Record<string, ScopeRule> = {};
  for (const [file, rules] of rulesByFile) {
    const copies: ScopeRule[] = [];
    for (const rule of rules) copies.push(mergeScopesCopy(rule));
    let folded = copies[0];
    for (const rule of copies.slice(1)) folded = mergeScopesPair(folded, rule);
    merged[file] = folded;
  }
  return merged;
}

/** A copy that shares no array with the input. */
function mergeScopesCopy(rule: ScopeRule): ScopeRule {
  if (typeof rule === "string") return rule;
  if (rule.add === undefined) return { edit: [...rule.edit] };
  return { edit: [...rule.edit], add: Array.isArray(rule.add) ? [...rule.add] : true };
}

function mergeScopesPair(left: ScopeRule, right: ScopeRule): ScopeRule {
  if (left === "any" || right === "any") return "any";
  if (left === "append" && right === "append") return "append";
  if (left === "append") return { edit: [...mergeScopesEdit(right)], add: true };
  if (right === "append") return { edit: [...mergeScopesEdit(left)], add: true };
  const edit = [...new Set([...left.edit, ...right.edit])];
  const add = mergeScopesAdd({ left: left.add, right: right.add });
  return add === undefined ? { edit } : { edit, add };
}

function mergeScopesEdit(rule: ScopeRule): string[] {
  return typeof rule === "string" ? [] : rule.edit;
}

interface MergeScopesAddOptions {
  left: true | string[] | undefined;
  right: true | string[] | undefined;
}

function mergeScopesAdd(options: MergeScopesAddOptions): true | string[] | undefined {
  const { left, right } = options;
  if (left === true || right === true) return true;
  if (left === undefined && right === undefined) return undefined;
  return [...new Set([...(left ?? []), ...(right ?? [])])];
}
