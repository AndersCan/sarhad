// A scope's right to add new top-level names: `add: true`, `append`, or name patterns such as `add: ["total*"]`.

/** The parts of a scope rule that say which new top-level names it may add. */
export interface AddRule {
  add: boolean;
  append: boolean;
  /** From `add: ["<prefix>*", ...]`: each prefix, without its `*`. */
  addPrefixes?: string[];
  /** From `add: ["<name>", ...]`: each exact top-level name, repeats dropped. */
  addNames?: string[];
}

export interface AddOptions {
  glob: string;
  fileName: string;
  /** True when the YAML wrote `add` as a plain word that YAML 1.1 reads as a boolean (`yes`, `off`): refused, not a name. */
  plainWord?: boolean;
}

export type ParsedAdd =
  | { ok: true; add: boolean; addPrefixes?: string[]; addNames?: string[] }
  | { ok: false; message: string };

const NAME_PATTERN = /^[^*?\s]+\*$/;
const EXACT_NAME_PATTERN = /^(?!.*::)[^*?\s<>]+$/;

/**
 * Reads the `add` value of one scope rule as YAML parsed it. Failures come back as `ok: false` with a message naming
 * the scope; nothing is thrown. An empty list reads as `add: false` with no `addPrefixes` key.
 */
export function parseAdd(value: unknown, options: AddOptions): ParsedAdd {
  if (options.plainWord) return shapeError(options);
  const isAbsent = value === undefined || value === null;
  if (isAbsent || value === false) return { ok: true, add: false };
  if (value === true) return { ok: true, add: true };
  if (typeof value === "string") return parsePatterns([value], options);
  if (Array.isArray(value)) {
    if (!value.every(isString)) return shapeError(options);
    return parsePatterns(value, options);
  }
  return shapeError(options);
}

/**
 * The name starts a rule may add under: `""` (every name) first when `add` or `append` is true, then its
 * `addPrefixes` in order with repeats dropped. Callers test names with `startsWith` against this list.
 */
export function addPrefixes(rule: AddRule): string[] {
  const prefixes: string[] = [];
  if (rule.add || rule.append) prefixes.push("");
  for (const prefix of rule.addPrefixes ?? []) {
    if (!prefixes.includes(prefix)) prefixes.push(prefix);
  }
  return prefixes;
}

/**
 * The exact top-level names a rule may add, in order with repeats dropped. Callers test a name with `===`
 * against this list, and it stays apart from `addPrefixes` so an exact name never matches a longer name.
 */
export function addNamesOf(rule: AddRule): string[] {
  return [...new Set(rule.addNames ?? [])];
}

export interface GrantOptions {
  parent: AddRule;
}

/**
 * Whether one parent rule grants all of a child rule's add rights: the child's `add` and `append` need the matching
 * parent right, each of the child's `addPrefixes` must start with a name start the parent's `addPrefixes` covers, and
 * each of the child's `addNames` must be a name the parent lists exactly or starts with one of its name starts.
 * A child with no add right is always granted.
 */
export function addGranted(child: AddRule, options: GrantOptions): boolean {
  const parent = options.parent;
  if (child.add && !parent.add) return false;
  const parentAppends = parent.add || parent.append;
  if (child.append && !parentAppends) return false;
  const parentPrefixes = addPrefixes(parent);
  for (const name of child.addPrefixes ?? []) {
    if (!parentPrefixes.some((prefix) => name.startsWith(prefix))) return false;
  }
  const parentNames = addNamesOf(parent);
  for (const name of addNamesOf(child)) {
    if (parentNames.includes(name)) continue;
    if (!parentPrefixes.some((prefix) => name.startsWith(prefix))) return false;
  }
  return true;
}

function isString(item: unknown): item is string {
  return typeof item === "string";
}

/**
 * Splits the items of one `add` list into name starts (`"<start>*"`) and exact names (no `*`, `?` or whitespace).
 * Any other item fails with a message naming it. Empty lists carry no key for either kind.
 */
function parsePatterns(items: string[], options: AddOptions): ParsedAdd {
  const prefixes: string[] = [];
  const names: string[] = [];
  for (const item of items) {
    if (NAME_PATTERN.test(item)) {
      const prefix = item.slice(0, -1);
      if (!prefixes.includes(prefix)) prefixes.push(prefix);
    } else if (EXACT_NAME_PATTERN.test(item)) {
      if (!names.includes(item)) names.push(item);
    } else {
      return patternError(item, options);
    }
  }
  const parsed: ParsedAdd = { ok: true, add: false };
  if (prefixes.length > 0) parsed.addPrefixes = prefixes;
  if (names.length > 0) parsed.addNames = names;
  return parsed;
}

/** The refusal for an `add` item that is neither an exact name nor a name start followed by one `*`. */
function patternError(item: string, options: AddOptions): ParsedAdd {
  return {
    ok: false,
    message: `scope "${options.glob}" in .scopes/${options.fileName}: add pattern "${item}" must be a name or a name start followed by one * (such as "total" or "total*")`,
  };
}

function shapeError(options: AddOptions): ParsedAdd {
  return {
    ok: false,
    message: `scope "${options.glob}" in .scopes/${options.fileName}: add must be true, false, or name patterns such as "total*"`,
  };
}
