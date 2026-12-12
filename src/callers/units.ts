// One file's callers as split units: each the whole top-level code that uses the symbol, those lines marked.
import { enclosing, type Enclosure } from "./mentions.ts";
import { type Row, type Unit, unitOf } from "../split/pack.ts";
import { extract } from "../entities.ts";

/** What starts a shown line that names the symbol. */
export const MENTION_MARK = "> ";
/** What starts every other shown line: as wide as the mark, so the code keeps its indentation. */
export const NO_MARK = "  ";

interface FileCallerUnitsOptions {
  text: string;
  /** The 1-based lines that use the symbol, as `callerLines` (src/lsp/sites.ts) gives them. */
  lines: number[];
}

/**
 * The caller units of one file, ascending by first line; `[]` when no grammar covers it or no line is given. Each
 * given line is marked; a given line no top-level code holds adds nothing. Two enclosures merge into one unit, from
 * the least start to the greatest end, when their lines overlap or when a name of each has the same text before its
 * first `::` (the name a scope gives both, so no two chunks share it).
 */
export async function fileCallerUnits(file: string, options: FileCallerUnitsOptions): Promise<Unit[]> {
  const entities = await extract(file, options.text);
  if (!entities) return [];
  const marked = new Set(options.lines);
  const enclosures: Enclosure[] = [];
  for (const line of [...marked].sort((a, b) => a - b)) {
    const enclosure = enclosing(line, { entities });
    if (enclosure) enclosures.push(enclosure);
  }
  const textLines = linesOf(options.text);
  const units: Unit[] = [];
  for (const area of mergeAreas(enclosures)) {
    const rows: Row[] = [];
    for (let line = area.start; line <= area.end; line++) {
      const mark = marked.has(line) ? MENTION_MARK : NO_MARK;
      rows.push({ text: mark + textLines[line - 1], line });
    }
    units.push(unitOf({ file, rows, entities: area.names }));
  }
  return units;
}

function linesOf(text: string): string[] {
  const lines = text.split("\n");
  if (text.endsWith("\n")) lines.pop();
  return lines;
}

/**
 * Enclosures in ascending start order. Two merge when their lines overlap or a name of each has the same scope name
 * (the text before its first `::`); a merged range is compared again, so it may pull in further enclosures.
 */
function mergeAreas(enclosures: Enclosure[]): Enclosure[] {
  const sorted = [...enclosures].sort((left, right) => left.start - right.start);
  const areas: Enclosure[] = [];
  for (const enclosure of sorted) areas.push({ start: enclosure.start, end: enclosure.end, names: [...enclosure.names] });
  let pair = firstMergeable(areas);
  while (pair) {
    const [kept, gone] = pair;
    kept.start = Math.min(kept.start, gone.start);
    kept.end = Math.max(kept.end, gone.end);
    for (const name of gone.names) if (!kept.names.includes(name)) kept.names.push(name);
    areas.splice(areas.indexOf(gone), 1);
    pair = firstMergeable(areas);
  }
  return areas;
}

/** The first two areas, in list order, that merge; undefined when none does. */
function firstMergeable(areas: Enclosure[]): [Enclosure, Enclosure] | undefined {
  for (const [index, left] of areas.entries()) {
    for (const right of areas.slice(index + 1)) if (mergesWith(left, right)) return [left, right];
  }
  return undefined;
}

function mergesWith(left: Enclosure, right: Enclosure): boolean {
  if (Math.max(left.start, right.start) <= Math.min(left.end, right.end)) return true;
  return left.names.some((name) => {
    const scope = scopeName(name);
    return scope !== "<top-level>" && right.names.some((other) => scopeName(other) === scope);
  });
}

/** The text before the first `::`, as a scope names an entity (the same cut `callerScope` makes). */
function scopeName(entity: string): string {
  const cut = entity.indexOf("::");
  return cut === -1 ? entity : entity.slice(0, cut);
}
