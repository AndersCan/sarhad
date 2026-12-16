// .scopes/<agent>.yaml:  <glob>: any | append | { edit: [names], add: bool | name patterns }
import { addPrefixes, parseAdd } from "./grant/add.ts";
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { isAlias, isMap, isScalar, parse, parseDocument } from "yaml";
import type { Change } from "./diff.ts";

/** `addPrefixes`: from `add: ["total*"]`, the starts of the new names the rule may add; absent when `add` is a boolean. */
type Rule = { edit: string[]; add: boolean; any: boolean; append: boolean; addPrefixes?: string[] };
export type Scope = { agent: string; glob: string; re: RegExp; rule: Rule };

type GlobOptions = { glob: string; fileName: string };
type CompiledGlob = { ok: true; re: RegExp } | { ok: false; message: string };

/**
 * `**\/` is zero or more directories (so src/**\/util.ts matches src/util.ts, not src/my-util.ts); `**` is anything,
 * and a trailing `**\/` (src/**\/) is anything too, as it was before. `**` glued to other characters (src/a**) is refused:
 * it would quietly claim src/abc/util.ts.
 */
export function globRe(options: GlobOptions): CompiledGlob {
  const { glob, fileName } = options;
  const glued = [...glob.matchAll(/\*\*/g)].some((match) => {
    const index = match.index ?? 0;
    const wholeStart = index === 0 || glob[index - 1] === "/";
    const wholeEnd = index + 2 === glob.length || glob[index + 2] === "/";
    return !(wholeStart && wholeEnd);
  });
  if (glued) return { ok: false, message: `scope glob "${glob}" in .scopes/${fileName}: ** must be a whole path segment (use * inside a name)` };
  const body = glob.replace(/\*\*\/$/, "**").replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*\*\/|\*\*|\*|\?/g, (token) => token === "**/" ? "(?:.*/)?" : token === "**" ? ".*" : token === "*" ? "[^/]*" : "[^/]");
  return { ok: true, re: new RegExp("^" + body + "$", "s") };
}

/** File name → text of each `.scopes/*.yaml|*.yml`, sorted by name. Empty when there is no `.scopes/`. */
export function readScopeFiles(repo: string): Record<string, string> {
  const dir = join(repo, ".scopes");
  const files: Record<string, string> = {};
  if (!existsSync(dir)) return files;
  for (const fileName of readdirSync(dir).sort()) {
    if (/\.ya?ml$/.test(fileName)) files[fileName] = readFileSync(join(dir, fileName), "utf8");
  }
  return files;
}

export type ParsedScopes = { ok: true; scopes: Scope[] } | { ok: false; message: string };

const NULL_TAG = "tag:yaml.org,2002:null";

function hasNullTag(node: unknown): boolean {
  return typeof node === "object" && node !== null && "tag" in node && node.tag === NULL_TAG;
}

/** True when the YAML holds no value at all: blank, only comments, or only a `---` marker. A tag (`!!null`) or anchor (`&a`) is content. */
function isEmptyDocument(text: string): boolean {
  const contents = parseDocument(text).contents;
  return contents === null || (isScalar(contents) && contents.source === "" && contents.tag === undefined && contents.anchor === undefined);
}

export function parseScopes(files: Record<string, string>): ParsedScopes {
  const scopes: Scope[] = [];
  // alpha.yaml beside alpha.yml would give one agent two scope files: which one wins would depend on the name
  const fileOf = new Map<string, string>();
  for (const [fileName, text] of Object.entries(files)) {
    const agent = fileName.replace(/\.ya?ml$/, "");
    const first = fileOf.get(agent);
    if (first !== undefined) return { ok: false, message: `.scopes/${first} and .scopes/${fileName} both name agent ${agent}; keep one file per agent` };
    fileOf.set(agent, fileName);
    let doc: Record<string, unknown>;
    try {
      // Only a document with no content reads as no rules; `null` or `~` is a bare scalar like any other.
      // A !!null tag on a mapping or sequence body parses as that body, so the tag must be checked on the document itself.
      const document = parseDocument(text);
      const contents = document.contents;
      if (contents?.tag === NULL_TAG) return { ok: false, message: `.scopes/${fileName}: "null" is not a mapping of globs` };
      // A !!null tag on a glob or on its rule reads as the rule itself, so it is refused like the document-level tag.
      // An alias (*n) to such a node carries no tag of its own, so it is resolved to its target first.
      function targetOf(node: unknown): unknown {
        return isAlias(node) ? node.resolve(document) : node;
      }
      // The fields of a rule (edit, add, ...) get the same check, including values reached through an alias.
      function hasNullField(node: unknown): boolean {
        const rule = targetOf(node);
        return isMap(rule) && rule.items.some((field) => hasNullTag(targetOf(field.key)) || hasNullTag(targetOf(field.value)));
      }
      if (isMap(contents) && contents.items.some((pair) => hasNullTag(targetOf(pair.key)) || hasNullTag(targetOf(pair.value)) || hasNullField(pair.value))) {
        return { ok: false, message: `.scopes/${fileName}: "null" is not a glob or a rule` };
      }
      doc = (parse(text) ?? (isEmptyDocument(text) ? {} : null)) as Record<string, unknown>;
    } catch (error: unknown) {
      const reason = error instanceof Error ? error.message : String(error);
      return { ok: false, message: `.scopes/${fileName}: ${reason}` };
    }
    /**
     * A file that parses to a bare scalar would otherwise read as no rules: every edit is CREEP with no hint why.
     * A !!timestamp parses to a Date, an object with no own keys: it too is a scalar and must be refused.
     * A !!binary parses to a Uint8Array whose indices would read as globs; it is a scalar too.
     */
    const isScalarDoc = doc === null || typeof doc !== "object" || doc instanceof Date || doc instanceof Uint8Array;
    if (isScalarDoc) {
      const shown = doc instanceof Date ? doc.toISOString().slice(0, 10) : doc instanceof Uint8Array ? Buffer.from(doc).toString("utf8") : String(doc);
      return { ok: false, message: `.scopes/${fileName}: "${shown}" is not a mapping of globs` };
    }
    // A top-level list read its indices as globs: `- src/**: any` gave glob "0" with no rights, so every edit was CREEP with no hint why.
    /** A !!omap parses to a Map, not an array: refuse it as a list too */
    if (Array.isArray(doc) || doc instanceof Map) return { ok: false, message: `.scopes/${fileName}: a list is not a mapping of globs` };
    for (const [glob, value] of Object.entries(doc)) {
      const options = (value && typeof value === "object" ? value : {}) as { edit?: string[] | string; add?: boolean };
      const compiled = globRe({ glob, fileName });
      if (!compiled.ok) return compiled;
      const isScalar = value !== null && typeof value !== "object";
      const isKnownScalar = value === "any" || value === "append";
      if (isScalar && !isKnownScalar) {
        return { ok: false, message: `scope "${glob}" in .scopes/${fileName}: "${value}" is not any, append or a mapping` };
      }
      // A list such as [a] has no edit or add keys, so it read as no rights and every edit under it was CREEP with no hint why.
      // A !!omap value parses to a Map with no edit or add keys: refuse it like a list
      if (Array.isArray(value) || value instanceof Map) {
        return { ok: false, message: `scope "${glob}" in .scopes/${fileName}: a list is not any, append or a mapping with edit and add` };
      }
      // An edit that is neither a name nor a list of names read as no rights, so every edit under it was CREEP with no hint why
      const rawEdit: unknown = options.edit;
      const isNameList = Array.isArray(rawEdit) && rawEdit.every((name) => typeof name === "string");
      const isEditValue = rawEdit == null || typeof rawEdit === "string" || isNameList;
      if (!isEditValue) {
        return { ok: false, message: `scope "${glob}" in .scopes/${fileName}: edit must be a name or a list of names` };
      }
      // A scalar edit is one name; as a string, includes() would match by substring
      const edit = typeof options.edit === "string" ? [options.edit] : options.edit ?? [];
      const add = parseAdd(addValueOf(value), { glob, fileName });
      if (!add.ok) return add;
      const prefixes = add.addPrefixes ? { addPrefixes: add.addPrefixes } : {};
      scopes.push({ agent, glob, re: compiled.re,
        rule: { edit, add: add.add, any: value === "any", append: value === "append", ...prefixes } });
    }
  }
  return { ok: true, scopes };
}

export type Verdict = { agents: string[]; why: string };

/** A rule's `add` value, whatever its type; undefined for a scalar rule (`any`, `append`). */
function addValueOf(value: unknown): unknown {
  return value && typeof value === "object" && "add" in value ? value.add : undefined;
}

interface RankOptions {
  name: string;
}

/** The length of the longest add start of `rule` that `name` begins with; -1 when the rule may add no such name. */
function addRank(rule: Rule, options: RankOptions): number {
  let rank = -1;
  for (const prefix of addPrefixes(rule)) if (options.name.startsWith(prefix)) rank = Math.max(rank, prefix.length);
  return rank;
}

interface AddsNewNameOptions {
  file: string;
  name: string;
  scopes: Scope[];
}

/** A new name goes to the scopes whose add pattern is the longest start of it; `add: true` and `append` start every name. */
function addsNewName(rule: Rule, options: AddsNewNameOptions): boolean {
  const rank = addRank(rule, options);
  let best = -1;
  for (const scope of options.scopes) if (scope.re.test(options.file)) best = Math.max(best, addRank(scope.rule, options));
  return rank >= 0 && rank === best;
}

interface NameCheck { top: string }

/** Whether a scope's rule lets its owner touch the top-level entity `options.top` (a whole file is `<file>`). */
function allowsName(rule: Rule, options: NameCheck): boolean {
  return rule.any || options.top === "<file>" || rule.edit.includes(options.top);
}

/** Which agents' scopes allow this change. Scopes name top-level entities; a member edit is an edit of its container. */
export function claims(c: Change, scopes: Scope[]): Verdict {
  const agents = new Set<string>();
  let why = "no scope claims it";
  const allows = (file: string, test: (r: Rule) => boolean, whyNot: (s: Scope) => string) => {
    const ok = new Set<string>();
    for (const s of scopes) {
      if (!s.re.test(file)) continue;
      if (s.rule.any || test(s.rule)) ok.add(s.agent);
      else why = whyNot(s);
    }
    return ok;
  };
  const notListed = (name: string) => (s: Scope) =>
    s.rule.append ? "scope is append-only" : `${name} not in ${s.agent}'s edit list`;
  if (c.path === "<top-level>") {
    // Import lines go to any scope on the file that grants something; other statements need add, append or any.
    const statementsTouched = !c.statements || c.statements.changed;
    why = "no scope covers this file";
    for (const scope of scopes) {
      if (!scope.re.test(c.file)) continue;
      if (!grantsSomething(scope)) why = `${scope.agent}'s scope grants nothing on ${c.file}`;
      else if (statementsTouched && !(scope.rule.any || scope.rule.add || scope.rule.append)) why = `top-level statements need add in ${scope.agent}'s scope`;
      else agents.add(scope.agent);
    }
    return { agents: [...agents], why: agents.size ? "" : why };
  }
  const newTop = c.type === "added" && !c.path.includes("::");
  const created = (r: Rule) => c.fileCreated && r.add;

  if (c.type === "moved") {
    // A move inside one agent's scope is that agent's own rename: the scope must allow the old and the new name.
    const oldFile = c.oldFile ?? c.file;
    const oldTop = (c.oldPath ?? c.path).split("::")[0];
    for (const scope of scopes) {
      const ownsBoth = scope.re.test(oldFile) && scope.re.test(c.file);
      const allowsBoth = allowsName(scope.rule, { top: oldTop }) && allowsName(scope.rule, { top: c.top });
      if (ownsBoth && allowsBoth) agents.add(scope.agent);
    }
    // Leaving the old file is an edit there; arriving is an add here. Both must be allowed.
    // Checked arriving first: when both ends refuse, the name the agent may not edit is the reason shown, not the add.
    const beforeTo = why;
    const arriving = allows(c.file, (r) => addsNewName(r, { file: c.file, name: c.top, scopes }) || created(r), () => `cannot add to ${c.file}`);
    const destRefused = why !== beforeTo;
    const sourceWhy = notListed(c.oldPath ?? c.path);
    // When the destination refused, only a scope that also covers the destination may replace that reason with a source one.
    const from = allows(oldFile, (r) => r.edit.includes(oldTop), (scope) => destRefused && !scope.re.test(c.file) ? why : sourceWhy(scope));
    for (const a of from) if (arriving.has(a)) agents.add(a);
    const noAgentAtBothEnds = from.size && arriving.size && !agents.size;
    if (noAgentAtBothEnds) why = "move needs one agent allowed at both ends";
  } else {
    const names = c.type === "renamed" ? [c.oldPath!.split("::")[0], c.top] : [c.top];
    for (const a of allows(c.file,
      // A new name in a created file still goes by the longest add pattern, so `add: true` does not share it with a pattern's owner.
      (r) => (!newTop && created(r)) || (newTop && addsNewName(r, { file: c.file, name: c.top, scopes })) || (!newTop && names.every((n) => r.edit.includes(n)) ),
      (s) => newTop && s.rule.addPrefixes ? `${c.top} matches none of ${s.agent}'s add patterns` : notListed(c.top)(s))) agents.add(a);
  }
  return { agents: [...agents], why: agents.size ? "" : why };
}

export const inAnyScope = (file: string, scopes: Scope[]) => scopes.some((s) => s.re.test(file));

/** Whether a scope grants any right; a glob with no value, `{}` or `{edit: []}` matches files but grants nothing. */
export function grantsSomething(scope: Scope) {
  return scope.rule.any || scope.rule.append || scope.rule.add || scope.rule.edit.length > 0 || (scope.rule.addPrefixes?.length ?? 0) > 0;
}
