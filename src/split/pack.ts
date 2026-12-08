// Packs units of work into chunks that each fit a token budget.
import { estimateTokens } from "./tokens.ts";

export type Tier = "high" | "mid" | "low";

/** One line an agent reads. `line` is the file line it shows; a removed diff line or a hunk header has none. */
export interface Row {
  text: string;
  line?: number;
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
}

export interface Chunk {
  id: number;
  tier?: Tier;
  tokens: number;
  units: Unit[];
}

/** The fence lines and blank lines around every unit when written out. */
export const UNIT_OVERHEAD = 8;
/** The chunk's title line and spacing, before any note. */
export const CHUNK_OVERHEAD = 30;

/** The cost of a unit's heading (file, widest line range, entities, part), so the budget holds for the written file. */
function headingTokens(unit: Pick<Unit, "file" | "entities">): number {
  return estimateTokens(`## ${unit.file}:99999-99999: ${unit.entities.join(", ")} (part 99/99)`) + UNIT_OVERHEAD;
}

/** A unit with its cost: its rows plus its heading. */
export function unitOf(parts: Omit<Unit, "tokens">): Unit {
  return { ...parts, tokens: estimateTokens(parts.rows.map((row) => row.text).join("\n")) + headingTokens(parts) };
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

/** Cuts a unit over the budget into consecutive parts by rows; a single row, or a unit with no rows, over the budget stays one part. */
export function cutUnit(unit: Unit, options: { budget: number }): Unit[] {
  if (unit.tokens <= options.budget || unit.rows.length === 0) return [unit];
  const groups: Row[][] = [];
  let current: Row[] = [];
  // Summing rows one by one never undercounts the joined text, so no part runs over.
  const heading = headingTokens(unit) + Math.max(0, unit.tokens - unitOf(unit).tokens);
  let running = heading;
  for (const row of unit.rows) {
    const cost = estimateTokens(`${row.text}\n`);
    if (current.length > 0 && running + cost > options.budget) {
      groups.push(current);
      current = [];
      running = heading;
    }
    current.push(row);
    running += cost;
  }
  if (current.length > 0) groups.push(current);
  // Cost the caller added on top of rows and heading (an implement unit's scope line) carries to every part.
  const extra = Math.max(0, unit.tokens - unitOf(unit).tokens);
  return groups.map((rows, index) => {
    const entities = entitiesShown(unit, { rows });
    const part = unitOf({ ...unit, rows, entities });
    return { ...part, tokens: part.tokens + extra, part: { index: index + 1, count: groups.length } };
  });
}

/** The unit's entities a part of it shows: each whose span meets the part's lines, and each with no span. */
function entitiesShown(unit: Unit, options: { rows: Row[] }): string[] {
  const range = lineRange(options);
  const { spans } = unit;
  if (!range || !spans) return unit.entities;
  return unit.entities.filter((name) => {
    const span = spans[name];
    return span === undefined || (span.start <= range.end && range.start <= span.end);
  });
}

const TIER_ORDER: (Tier | undefined)[] = ["high", "mid", "low", undefined];

/**
 * Units in, chunks out, each at most `budget` tokens unless one row alone is larger. Chunks never mix tiers,
 * so each can go to a different reviewer. A file that fits stays in one chunk; a larger one is split between
 * units, in order. Files are placed in the order given, each into the first chunk with room.
 */
export function pack(units: Unit[], options: { budget: number }): Chunk[] {
  const { budget } = options;
  const cut = units.flatMap((unit) => cutUnit(unit, { budget }));
  const chunks: Chunk[] = [];
  for (const tier of TIER_ORDER) {
    const tierChunks: Chunk[] = [];
    const ofTier = cut.filter((unit) => unit.tier === tier);
    for (const item of fileItems(ofTier, { budget })) {
      const tokens = sumTokens(item);
      const home = tierChunks.find((chunk) => chunk.tokens + tokens <= budget);
      if (home) {
        home.units.push(...item);
        home.tokens += tokens;
      } else tierChunks.push({ id: 0, ...(tier ? { tier } : {}), tokens, units: [...item] });
    }
    chunks.push(...tierChunks);
  }
  return chunks.map((chunk, index) => ({ ...chunk, id: index + 1 }));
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
    for (const unit of fileUnits) {
      if (run.length > 0 && sumTokens(run) + unit.tokens > options.budget) {
        items.push(run);
        run = [];
      }
      run.push(unit);
    }
    if (run.length > 0) items.push(run);
  }
  return items;
}
