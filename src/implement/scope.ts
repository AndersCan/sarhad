// What each `split implement` chunk may change, written as the rules of a .scopes file.
import { type Chunk, lineRange, type Unit } from "../split/pack.ts";

/** One file's rule in a chunk's scope; `add` is `true` (any new name) or name patterns such as `"total*"`. */
export type ScopeRule = "any" | "append" | { edit: string[]; add?: true | string[] };

export interface ChunkScopeOptions {
  /** Every chunk of the split, this one included. */
  chunks: Chunk[];
  /** `--match` was given: the chunks' entities are the only work, and the rest of each file is context. */
  match?: true;
}

/** What one implement chunk may change, as the rules of a .scopes file. A caller passes every chunk of the split. */
export function chunkScope(chunk: Chunk, options: ChunkScopeOptions): Record<string, ScopeRule> {
  const index = indexOf(options.chunks);
  const scope: Record<string, ScopeRule> = {};
  for (const file of new Set(chunk.units.map((unit) => unit.file))) {
    const rule = ruleOf(chunk.id, { file, match: options.match, index });
    if (rule !== undefined) scope[file] = rule;
  }
  for (const unit of chunk.units) {
    const from = unit.renamedFrom;
    const isFirst = index.get(unit.file)?.firstId === chunk.id;
    if (from === undefined || !isFirst) continue;
    if (!isWild(from)) scope[from] = "any";
  }
  return scope;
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
  /** Patterns per chunk id, with and without `--match`; without it the first chunk's entities take none. */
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
      patterns: { match: patternsOf(owned, {}), plain: patternsOf(owned, { exempt: firstId }) },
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

/** Patterns per chunk: each pattern goes to the first owned entity, in owner order, that yields it. */
function patternsOf(owned: Owned[], options: PatternOptions): Map<number, string[]> {
  const taken = new Set<string>();
  const byChunk = new Map<number, string[]>();
  for (const { name, id } of owned) {
    if (id === options.exempt) continue;
    const pattern = patternOf(name);
    if (pattern === undefined || taken.has(pattern)) continue;
    taken.add(pattern);
    const patterns = byChunk.get(id) ?? [];
    patterns.push(pattern);
    byChunk.set(id, patterns);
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
