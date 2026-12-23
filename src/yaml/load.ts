// A YAML text as its document and its value, with the refusals a scope file and a tier policy share.
import { type Document, isAlias, isMap, isScalar, isSeq, parseDocument, visit } from "yaml";

/** One `key: value` of a mapping, aliases resolved. */
export interface Field {
  key: unknown;
  value: unknown;
}

interface FieldsOptions {
  document: Document;
  /** The mappings being merged into one another so far: meeting one again is a cycle. */
  within?: unknown[];
}

function targetOf(node: unknown, options: FieldsOptions): unknown {
  return isAlias(node) ? node.resolve(options.document) : node;
}

/** A YAML 1.1 merge key parses to a scalar whose value is a Symbol described as "<<"; under 1.2 it is a plain "<<" string. */
function isMergeKey(node: unknown): boolean {
  return isScalar(node) && typeof node.value === "symbol";
}

/** A mapping's fields: its own, then those a `<<` merges in, which count only where no earlier field has the key. Empty for any other node. */
export function fieldsOf(node: unknown, options: FieldsOptions): Field[] {
  const map = targetOf(node, options);
  if (!isMap(map)) return [];
  const within = options.within ?? [];
  if (within.includes(map)) throw new Error("cyclic or too deeply nested `<<` merge");
  const own: Field[] = [];
  const merged: Field[] = [];
  for (const pair of map.items) {
    const key = targetOf(pair.key, options);
    const fieldValue = targetOf(pair.value, options);
    if (!isMergeKey(key)) {
      own.push({ key, value: fieldValue });
      continue;
    }
    // A merge value is one mapping or a sequence of them (<<: [*a, *b]).
    const sources = isSeq(fieldValue) ? fieldValue.items : [fieldValue];
    for (const source of sources) merged.push(...fieldsOf(source, { ...options, within: [...within, map] }));
  }
  return [...own, ...merged];
}

export interface LoadedYaml {
  document: Document;
  value: unknown;
}

/** The text's document and value; throws the first syntax error, as yaml's own `parse` does, and an Error for a cyclic `<<` merge. */
export function loadYaml(text: string): LoadedYaml {
  const document = parseDocument(text);
  const [error] = document.errors;
  if (error) throw error;
  for (const warning of document.warnings) process.emitWarning(warning);
  visit(document, { Map: (_key, map) => { fieldsOf(map, { document }); } });
  return { document, value: document.toJS() };
}

/** Why a text does not load. The yaml package recurses, so a document that nests too deeply runs out of stack: a RangeError, or a SyntaxError when that happens in a regex. */
export function yamlFailure(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.includes("Maximum call stack size exceeded") ? "nests too deeply" : message;
}
