// Packs units of work into chunks that each fit a token budget.
import type { BlockBase } from "./conflict/base.ts";
import { estimateTokens } from "./tokens.ts";

export type Tier = "high" | "mid" | "low";

/** One line an agent reads. `line` is the file line it shows; a removed diff line or a hunk header has none. */
export interface Row {
  text: string;
  line?: number;
}

/** A declaration of a unit's file shown beside it, read-only: its name and the lines that show it. */
export interface Context {
  name: string;
  rows: Row[];
  /** An import statement of the file that a unit's entities or shown declarations use. */
  import?: true;
  /** The file that declares it, when that is not the unit's own. */
  from?: string;
}

export interface Unit {
  file: string;
  rows: Row[];
  tokens: number;
  entities: string[];
  tier?: Tier;
  why?: string;
  part?: { index: number; count: number };
  /** File lines of each named entity, so a part can name only the ones it shows; an entity with none stays on every part. */
  spans?: Record<string, { start: number; end: number }>;
  /** For an entity the unit only removes, the 0-based indexes of the rows that remove it, so a part names it only where those rows sit. */
  removedRows?: Record<string, { start: number; end: number }>;
  /** A file a staged or committed rename moved here: its old path goes in the scope of the chunk holding the file's first part. */
  renamedFrom?: string;
  /** For a part, the unit it was cut from. */
  whole?: Unit;
  /** implement --match: the declarations of the file that the unit's entities name; counted in `tokens` by the caller, shown on every part. */
  context?: Context[];
  /** conflict: the names `check` will see resolving the block change, and whether it will see new ones; `any` for a whole-file decision. */
  claims?: { edit: string[]; add: boolean } | "any";
  /** conflict: the block's lines that hold top-level statement code. A file's units and parts that show one stay in one chunk. */
  statementLines?: Set<number>;
  /** conflict: `check` will count resolving the file's blocks as a change to its top-level statements. */
  editsTopLevel?: true;
  /** conflict: the block's base as the chunk shows it; its markdown is counted in `tokens`. */
  base?: BlockBase;
}

export interface Chunk {
  id: number;
  tier?: Tier;
  tokens: number;
  units: Unit[];
}

/** The 3-backtick fence lines and blank lines around every unit when written out. */
export const UNIT_OVERHEAD = 8;
/** The chunk's title line and spacing, before any note. */
export const CHUNK_OVERHEAD = 30;

/** A fence longer than any backtick run in the text, so the text cannot close it. */
export function fenceFor(text: string): string {
  const longest = Math.max(0, ...[...text.matchAll(/`+/g)].map((match) => match[0].length));
  return "`".repeat(Math.max(3, longest + 1));
}

/** The cost of a unit's heading (file, widest line range, part) and the fence around `text`, before its entity names. */
function frameTokens(file: string, options: { text: string }): number {
  // Each backtick is a token, twice: the opening and the closing fence.
  return estimateTokens(`## ${file}:99999-99999: (part 99/99)`) + UNIT_OVERHEAD + 2 * (fenceFor(options.text).length - 3);
}

/** An entity's cost in a heading: its name and the comma after it. */
function nameTokens(name: string): number {
  return estimateTokens(name) + 1;
}

function sumNames(names: string[]): number {
  return names.reduce((total, name) => total + nameTokens(name), 0);
}

/** A unit with its cost: its rows plus its heading and fence. */
export function unitOf(parts: Omit<Unit, "tokens">): Unit {
  const text = parts.rows.map((row) => row.text).join("\n");
  return { ...parts, tokens: estimateTokens(text) + frameTokens(parts.file, { text }) + sumNames(parts.entities) };
}

/** First and last file line a unit shows, or undefined when it shows none (a binary file, a pure deletion). */
export function lineRange(unit: Pick<Unit, "rows">): { start: number; end: number } | undefined {
  // A loop, not Math.min(...lines): spreading a generated file's hundreds of thousands of lines overflows the stack.
  let range: { start: number; end: number } | undefined;
  for (const { line } of unit.rows) {
    if (line === undefined) continue;
    range = range ? { start: Math.min(range.start, line), end: Math.max(range.end, line) } : { start: line, end: line };
  }
  return range;
}

/** A diff's `@@` row: it says where the hunk is, so a part never holds it alone. */
function isHunkHeader(row: Row): boolean {
  return row.line === undefined && row.text.startsWith("@@");
}

/**
 * Where each row sits in the file: its line. A run of rows with none (a hunk header, removed lines) pairs with the
 * added lines after it, the k-th removed with the k-th added, as a diff lists lines before their replacement; with
 * no added line after, the run sits at the next line, else the previous. Every row has a place unless none has a line.
 */
function placesOf(rows: Row[]): (number | undefined)[] {
  const places = rows.map((row) => row.line);
  let index = 0;
  while (index < rows.length) {
    if (places[index] !== undefined) {
      index++;
      continue;
    }
    let end = index;
    while (end < rows.length && rows[end].line === undefined) end++;
    let added = end;
    while (added < rows.length && rows[added].line !== undefined && rows[added].text.startsWith("+")) added++;
    let paired = 0;
    for (let at = index; at < end; at++) {
      places[at] = added > end ? rows[Math.min(end + paired, added - 1)].line : rows.at(end)?.line ?? places[index - 1];
      if (!isHunkHeader(rows[at])) paired++;
    }
    index = end;
  }
  return places;
}

/** The names of the unit's spanned entities that each place sits in. */
function namesAt(unit: Unit, options: { places: number[] }): Map<number, string[]> {
  const spans = unit.spans ?? {};
  const spanned = unit.entities.flatMap((name) => (spans[name] ? [{ name, ...spans[name] }] : [])).sort((left, right) => left.start - right.start);
  const names = new Map<number, string[]>();
  let next = 0;
  let open: typeof spanned = [];
  for (const place of [...new Set(options.places)].sort((left, right) => left - right)) {
    for (; next < spanned.length && spanned[next].start <= place; next++) open.push(spanned[next]);
    open = open.filter((span) => span.end >= place);
    names.set(place, open.map((span) => span.name));
  }
  return names;
}

/** Whether a conflict unit, or a part of one, shows top-level statement code of its block. */
export function showsStatements(unit: Unit): boolean {
  const { statementLines } = unit;
  return statementLines !== undefined && unit.rows.some((row) => row.line !== undefined && statementLines.has(row.line));
}

/**
 * Cuts a unit over the budget into consecutive parts by rows; a single row (with the hunk header before it), or a
 * unit with no rows, over the budget stays one part. A part names, and costs, only the entities its rows sit in and
 * those with no span, so a hunk naming many entities is not cut row by row. A part of blank rows only is left out.
 */
export function cutUnit(unit: Unit, options: { budget: number }): Unit[] {
  if (unit.tokens <= options.budget || unit.rows.length === 0) return [unit];
  // Cost the caller added on top of rows and heading (an implement unit's scope line) carries to every part.
  const extra = Math.max(0, unit.tokens - unitOf(unit).tokens);
  const places = placesOf(unit.rows);
  const { spans, removedRows } = unit;
  // With no row with a line, every part names every entity.
  const named = places[0] !== undefined ? namesAt(unit, { places: places.map((place) => place ?? 0) }) : undefined;
  // The rows each removed entity's lines sit in, so a part names it only there.
  const removedAt = new Map<number, string[]>();
  for (const [name, range] of Object.entries(removedRows ?? {})) {
    for (let index = range.start; index <= range.end; index++) removedAt.set(index, [...(removedAt.get(index) ?? []), name]);
  }
  function always(name: string): boolean {
    return removedRows?.[name] === undefined && (named === undefined || spans?.[name] === undefined);
  }
  // A part's fence is never wider than the whole unit's.
  const fixed = frameTokens(unit.file, { text: unit.rows.map((row) => row.text).join("\n") }) + sumNames(unit.entities.filter(always)) + extra;
  // A row that opens a spanned entity: a cut there keeps every entity before it whole.
  const rowNames = unit.rows.map((_, index) => named?.get(places[index] ?? 0) ?? []);
  const opens = rowNames.map((names, index) => names.some((name) => !(rowNames[index - 1] ?? []).includes(name)));
  const parts: { start: number; end: number; shown: Set<string> }[] = [];
  let current = { start: 0, shown: new Set<string>() };
  let running = fixed;
  for (let index = 0; index < unit.rows.length; index++) {
    const row = unit.rows[index];
    // Summing rows one by one never undercounts the joined text, so no part runs over.
    const cost = estimateTokens(`${row.text}\n`);
    const names = [...(named?.get(places[index] ?? 0) ?? []), ...(removedAt.get(index) ?? [])];
    const headerOnly = index - current.start === 1 && isHunkHeader(unit.rows[current.start]);
    const full = running + cost + newNameTokens(names, { shown: current.shown }) > options.budget;
    const cut = index > current.start && !headerOnly && full;
    if (cut) {
      // Back up to the last entity start in this part, so the entities it holds stay whole; with none, cut inside the entity.
      let entity = index;
      while (entity > current.start + 1 && !opens[entity]) entity--;
      const boundary = opens[entity] && !(entity - current.start === 1 && isHunkHeader(unit.rows[current.start])) ? entity : index;
      // The names the part keeps are those of its rows before the boundary, not of the rows it hands on.
      const shown = new Set<string>();
      for (let kept = current.start; kept < boundary; kept++) {
        for (const name of [...(named?.get(places[kept] ?? 0) ?? []), ...(removedAt.get(kept) ?? [])]) shown.add(name);
      }
      parts.push({ start: current.start, end: boundary, shown });
      current = { start: boundary, shown: new Set<string>() };
      running = fixed;
      index = boundary - 1;
      continue;
    }
    running += cost + newNameTokens(names, { shown: current.shown });
    for (const name of names) current.shown.add(name);
  }
  parts.push({ ...current, end: unit.rows.length });
  // A part of blank rows only shows nothing and names nothing: leave it out.
  const kept = parts.filter((bound) => {
    const rows = unit.rows.slice(bound.start, bound.end);
    return rows.some((row) => row.text.trim() !== "");
  });
  if (parts.length === 1 || kept.length === 0) return [unit];
  return kept.map((bound, index) => {
    const rows = unit.rows.slice(bound.start, bound.end);
    const entities = unit.entities.filter((name) => always(name) || bound.shown.has(name));
    const part = unitOf({ ...unit, rows, entities });
    const numbered = kept.length === 1 ? {} : { part: { index: index + 1, count: kept.length } };
    return { ...part, tokens: part.tokens + extra, ...numbered, whole: unit };
  });
}

/** What the names a row sits in add to a part's heading: those it does not name yet. */
function newNameTokens(names: string[], options: { shown: Set<string> }): number {
  return sumNames(names.filter((name) => !options.shown.has(name)));
}

const TIER_ORDER: (Tier | undefined)[] = ["high", "mid", "low", undefined];

/**
 * Units in, chunks out, each at most `budget` tokens, less its tier's note, unless one row alone is larger. Chunks
 * never mix tiers, so each can go to a different reviewer. A file that fits stays in one chunk; a larger one is split
 * between units, in order. Files are placed in the order given, each into the first chunk with room, never before
 * the chunk holding the file's previous units.
 */
export function pack(units: Unit[], options: { budget: number; notes?: Partial<Record<Tier, number>> }): Chunk[] {
  const chunks: Chunk[] = [];
  for (const tier of TIER_ORDER) {
    const budget = options.budget - (tier ? options.notes?.[tier] ?? 0 : 0);
    const tierChunks: Chunk[] = [];
    const tierUnits = units.filter((unit) => unit.tier === tier);
    const ofTier = tierUnits.flatMap((unit) => partsOf(unit, { budget }));
    // Where each file's last run went, so its later runs keep line order across chunks.
    const lastHome = new Map<string, number>();
    for (const item of fileItems(ofTier, { budget })) {
      const tokens = sumTokens(item);
      const { file } = item[0];
      const from = lastHome.get(file) ?? 0;
      const home = tierChunks.findIndex((chunk, index) => index >= from && chunk.tokens + tokens <= budget);
      if (home >= 0) {
        tierChunks[home].units.push(...item);
        tierChunks[home].tokens += tokens;
      } else tierChunks.push({ id: 0, ...(tier ? { tier } : {}), tokens, units: [...item] });
      lastHome.set(file, home >= 0 ? home : tierChunks.length - 1);
    }
    // Units placed together may have jumped ahead of others of their file: a chunk still reads top to bottom.
    const order = new Map(ofTier.map((unit, index) => [unit, index]));
    for (const chunk of tierChunks) {
      if (chunk.units.some(showsStatements)) chunk.units.sort((left, right) => (order.get(left) ?? 0) - (order.get(right) ?? 0));
    }
    chunks.push(...tierChunks);
  }
  return chunks.map((chunk, index) => ({ ...chunk, id: index + 1 }));
}

interface PartsOfOptions {
  budget: number;
}

/** The unit cut to the budget, or whole when every part would show conflicting statements and so land in one chunk. */
function partsOf(unit: Unit, options: PartsOfOptions): Unit[] {
  const parts = cutUnit(unit, options);
  return parts.every(showsStatements) ? [unit] : parts;
}

/** The file's units in order, those that show conflicting statements together at the first one's place, over the budget or not: a scope names a file's statements as one. */
function placedTogether(fileUnits: Unit[]): Unit[][] {
  const together = fileUnits.filter(showsStatements);
  const groups: Unit[][] = [];
  for (const unit of fileUnits) {
    if (unit === together[0]) groups.push(together);
    else if (!showsStatements(unit)) groups.push([unit]);
  }
  return groups;
}

function sumTokens(units: Unit[]): number {
  return units.reduce((total, unit) => total + unit.tokens, 0);
}

/** One item per file that fits the budget; a larger file becomes runs of its units, each run within budget. */
function fileItems(units: Unit[], options: { budget: number }): Unit[][] {
  const items: Unit[][] = [];
  for (const fileUnits of Map.groupBy(units, (unit) => unit.file).values()) {
    if (sumTokens(fileUnits) <= options.budget) {
      items.push(fileUnits);
      continue;
    }
    let run: Unit[] = [];
    for (const group of placedTogether(fileUnits)) {
      if (run.length > 0 && sumTokens(run) + sumTokens(group) > options.budget) {
        items.push(run);
        run = [];
      }
      run.push(...group);
    }
    if (run.length > 0) items.push(run);
  }
  return items;
}
