// Scopes on files sarhad has no grammar for: such a file is one entity, `<file>`, with no parts a scope could name.
import type { Rule, Scope } from "../scopes.ts";
import { addNamesOf, addPrefixes } from "./add.ts";
import { langFor } from "../lang.ts";

export const WHOLE_FILE = "<file>";

/** Whether sarhad splits this file into entities. */
export function isParsed(file: string): boolean {
  return langFor(file) !== undefined;
}

/** Whether a rule may change an existing file sarhad does not parse. */
export function holdsWholeFile(rule: Rule): boolean {
  return rule.any || rule.edit.includes(WHOLE_FILE);
}

interface UnparsedOptions {
  /** The files the scope's glob covers: the tracked ones, or the planned one. */
  covered: string[];
  tracked: Set<string>;
}

/**
 * Why a scope's names or additions do nothing, with what to write instead; undefined when they may do something. A
 * glob that also covers a parsed file is left alone: its names may be meant for that one.
 */
export function unparsedMessage(scope: Scope, options: UnparsedOptions): string | undefined {
  const { covered, tracked } = options;
  const [file, ...others] = covered;
  if (file === undefined) return undefined;
  if (holdsWholeFile(scope.rule) || covered.some(isParsed)) return undefined;
  const { agent, glob, rule } = scope;
  const more = others.length === 0 ? "" : ` and ${others.length} more`;
  if (rule.edit.length > 0) {
    const names = rule.edit.join(", ");
    return `${agent}'s edit list (${names}) matches nothing in ${file}${more}: sarhad does not parse such a file, so it has no names; write any to allow edits to it`;
  }
  const addsOnly = rule.append || addPrefixes(rule).length > 0 || addNamesOf(rule).length > 0;
  const namesExistingFile = glob === file && tracked.has(file);
  if (!addsOnly || !namesExistingFile) return undefined;
  const right = rule.append ? "append" : "add";
  return `${agent}'s ${right} allows no edit to ${file}: sarhad does not parse such a file, so it allows only creating one; write any to allow edits to it`;
}
