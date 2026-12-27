// What each `split implement` chunk may change, written as the rules of a .scopes file.
import { type Chunk, lineRange, type Unit } from "../split/pack.ts";

/** One file's rule in a chunk's scope; `add` is `true` (any new name) or name patterns such as `"total*"`. */
export type ScopeRule = "any" | "append" | { edit: string[]; add?: true | string[] };

export interface ChunkScopeOptions {
  /** Every chunk of the split, this one included. */
  chunks: Chunk[];
  /** `--match` was given: the chunks' entities are the only work, and the rest of each file is context. */
  match?: true;
  /** The repository's files, by repo-relative name: whether a test file already exists. Read by the caller; absent means none does. */
  repoFiles?: ReadonlySet<string>;
}

/** What one implement chunk may change, as the rules of a .scopes file. A caller passes every chunk of the split. */
export function chunkScope(chunk: Chunk, options: ChunkScopeOptions): Record<string, ScopeRule> {
  const index = indexOf(options.chunks);
  const scope: Record<string, ScopeRule> = {};
  for (const file of new Set(chunk.units.map((unit) => unit.file))) {
    const rule = ruleOf(chunk.id, { file, match: options.match, index });
    if (rule !== undefined) scope[file] = rule;
    const test = options.match ? testRuleOf(chunk.id, { file, index, repoFiles: options.repoFiles }) : undefined;
    if (test) scope[test[0]] = test[1];
  }
  for (const unit of chunk.units) {
    const from = unit.renamedFrom;
    const isFirst = index.get(unit.file)?.firstId === chunk.id;
    if (from === undefined || !isFirst) continue;
    if (!isWild(from)) scope[from] = "any";
  }
  return scope;
}

interface TestFileOfOptions {
  /** The entity that names the test file, when another chunk has the plain name. */
  owner?: string;
}

/** The test file beside `file`: `<stem>.test.<ext>`, or `<stem>.<owner in kebab-case>.test.<ext>` when an owner is given. None for a test file, another extension, or a name holding `*`, `?` or whitespace. */
export function testFileOf(file: string, options: TestFileOfOptions): string | undefined {
  const { owner } = options;
  const match = /^(.+)(\.(?:ts|tsx|js|jsx|mts|cts))$/.exec(file);
  const isTest = /\.(test|spec)\./.test(file);
  if (!match || isTest) return undefined;
  const [, stem, ext] = match;
  const part = owner === undefined ? "" : `.${kebab(owner)}`;
  const name = `${stem}${part}.test${ext}`;
  return /[\s*?]/.test(name) ? undefined : name;
}

/** `planTree` and `PlanTree` as `plan-tree`, `parseURLPath` as `parse-url-path`. */
function kebab(name: string): string {
  const words = name.replace(/([a-z0-9])([A-Z])/g, "$1-$2").replace(/([A-Z])([A-Z][a-z])/g, "$1-$2");
  return words.toLowerCase();
}

/** The patterns an entity may claim: its own, then its capitalised one (`planTree*` and `PlanTree*`). */
export function candidatePatternsOf(name: string): string[] {
  return [patternOf(name), cappedPatternOf(name)].filter((pattern): pattern is string => pattern !== undefined);
}

interface Held {
  id: number;
  unit: Unit;
}

interface Owned {
  name: string;
  id: number;
}

interface FileIndex {
  /** Chunk id of the file's first unit by line. */
  firstId: number | undefined;
  /** Ids of the chunks holding any unit of the file. */
  holders: Set<number>;
  /** The file's entities in owner order. */
  owned: Owned[];
  /** Patterns per chunk id: with `--match`, capitalised ones too; without it the first chunk's entities take none. */
  patterns: { match: Map<number, string[]>; plain: Map<number, string[]> };
}

interface RuleOptions {
  file: string;
  match?: true;
  index: Map<string, FileIndex>;
}

interface PatternOptions {
  /** The chunk whose entities take no patterns. */
  exempt?: number;
  /** Also give each entity's capitalised pattern, after every own pattern. */
  capitals?: true;
}

// chunkScope is asked once per chunk with the same array, so index each array's files once.
const indexes = new WeakMap<Chunk[], Map<string, FileIndex>>();

/** A name holding `*` or `?` reads back as a glob, so it cannot stand for one file. */
function isWild(name: string): boolean {
  return /[*?]/.test(name);
}

function indexOf(chunks: Chunk[]): Map<string, FileIndex> {
  const cached = indexes.get(chunks);
  if (cached) return cached;
  const heldByFile = new Map<string, Held[]>();
  for (const chunk of chunks) {
    for (const unit of chunk.units) {
      const held = heldByFile.get(unit.file) ?? [];
      held.push({ id: chunk.id, unit });
      heldByFile.set(unit.file, held);
    }
  }
  const index = new Map<string, FileIndex>();
  for (const [file, held] of heldByFile) {
    // Units ordered by the first line each shows (none is 0); ties keep chunk, then unit, order.
    held.sort((left, right) => (lineRange(left.unit)?.start ?? 0) - (lineRange(right.unit)?.start ?? 0));
    const owned = ownedOf(held);
    const firstId = held[0].id;
    index.set(file, {
      firstId,
      holders: new Set(held.map(({ id }) => id)),
      owned,
      patterns: { match: patternsOf(owned, { capitals: true }), plain: patternsOf(owned, { exempt: firstId }) },
    });
  }
  indexes.set(chunks, index);
  return index;
}

/** The file's entities in owner order: each with the chunk of the first unit that names it. */
function ownedOf(held: Held[]): Owned[] {
  const seen = new Set<string>();
  const owned: Owned[] = [];
  for (const { id, unit } of held) {
    for (const name of unit.entities) {
      if (seen.has(name)) continue;
      seen.add(name);
      owned.push({ name, id });
    }
  }
  return owned;
}

/** `<stem>*` for a name whose trailing `#<digits>` is removed; none when the stem is empty or holds whitespace, `*` or `?`. */
function patternOf(name: string): string | undefined {
  const stem = name.replace(/#\d+$/, "");
  if (stem === "" || /[\s*?]/.test(stem)) return undefined;
  return `${stem}*`;
}

/** The pattern of a name with its first letter upper-cased; none when the name does not start lower-case. */
function cappedPatternOf(name: string): string | undefined {
  if (!/^[a-z]/.test(name)) return undefined;
  const capital = name[0].toUpperCase();
  return patternOf(capital + name.slice(1));
}

/** Patterns per chunk: each pattern goes to the first owned entity, in owner order, that yields it. Own patterns are handed out over the whole file first; capitalised ones only where no entity's own pattern is the same and nobody took them. */
function patternsOf(owned: Owned[], options: PatternOptions): Map<number, string[]> {
  const own = new Set(owned.flatMap(({ name }) => patternOf(name) ?? []));
  const eligible = owned.filter(({ id }) => id !== options.exempt);
  const givenTo = new Map<string, number>();
  for (const { name, id } of eligible) {
    const pattern = patternOf(name);
    if (pattern !== undefined && !givenTo.has(pattern)) givenTo.set(pattern, id);
  }
  if (options.capitals) {
    for (const { name, id } of eligible) {
      const pattern = cappedPatternOf(name);
      if (pattern === undefined) continue;
      const isTaken = own.has(pattern) || givenTo.has(pattern);
      if (!isTaken) givenTo.set(pattern, id);
    }
  }
  const byChunk = new Map<number, string[]>();
  for (const { name, id } of eligible) {
    const candidates = options.capitals ? [patternOf(name), cappedPatternOf(name)] : [patternOf(name)];
    const patterns = byChunk.get(id) ?? [];
    for (const pattern of candidates) {
      if (pattern === undefined) continue;
      const isNew = givenTo.get(pattern) === id && !patterns.includes(pattern);
      if (isNew) patterns.push(pattern);
    }
    if (patterns.length > 0) byChunk.set(id, patterns);
  }
  return byChunk;
}

function ruleOf(chunkId: number, options: RuleOptions): ScopeRule | undefined {
  const { file, match } = options;
  const entry = options.index.get(file) ?? { firstId: undefined, holders: new Set<number>(), owned: [], patterns: { match: new Map<number, string[]>(), plain: new Map<number, string[]>() } };
  const { firstId, owned } = entry;
  const starred = isWild(file);
  if (!match && [...entry.holders].every((id) => id === chunkId)) return starred ? undefined : "any";
  if (!match && owned.length === 0) return firstId === chunkId && !starred ? "any" : undefined;
  const edit: string[] = [];
  for (const { id, name } of owned) if (id === chunkId) edit.push(name);
  if (!match && firstId === chunkId) return { edit, add: true };
  if (edit.length === 0) return undefined;
  const patterns = (match ? entry.patterns.match : entry.patterns.plain).get(chunkId) ?? [];
  return patterns.length > 0 ? { edit, add: patterns } : { edit };
}

interface TestRuleOptions {
  file: string;
  index: Map<string, FileIndex>;
  repoFiles?: ReadonlySet<string>;
}

/** The test file rule for a chunk that holds entities of `file`: the chunk with the file's first entity takes the plain name, another its first own entity without an overload suffix. `any` for a new file, `append` for one that exists. */
function testRuleOf(chunkId: number, options: TestRuleOptions): [string, ScopeRule] | undefined {
  const entry = options.index.get(options.file);
  if (!entry || entry.owned.length === 0) return undefined;
  const first = entry.owned[0].id === chunkId;
  const owner = first ? undefined : entry.owned.find(({ id, name }) => id === chunkId && !/#\d+$/.test(name))?.name;
  if (!first && owner === undefined) return undefined;
  const test = testFileOf(options.file, { owner });
  if (test === undefined) return undefined;
  // `cart` and `Cart` name the same file: the first of them has it, the chunk with the plain name aside.
  const later = entry.owned.filter(({ id }) => id !== entry.owned[0].id);
  const namesake = owner === undefined ? undefined : later.find(({ name }) => testFileOf(options.file, { owner: name }) === test);
  if (namesake !== undefined && namesake.id !== chunkId) return undefined;
  // `plan.imports.test.ts` is the test of `plan.imports.ts` when that file exists, not of `imports` in `plan.ts`.
  const tested = test.replace(".test.", ".");
  const isAnothers = owner !== undefined && (options.repoFiles?.has(tested) ?? false);
  // A test file that this run splits is that chunk's work, not a rule of its own.
  if (isAnothers || options.index.has(test)) return undefined;
  return [test, options.repoFiles?.has(test) ? "append" : "any"];
}
