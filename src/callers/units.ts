// The call sites of one symbol as split units: each the whole top-level code that names it, those lines marked.
import { definitionsOf, type Span, type SymbolRef } from "./symbol.ts";
import { enclosing, type Enclosure, mentionOffsets } from "./mentions.ts";
import { type Entity, extract } from "../entities.ts";
import { git, ignored } from "../git.ts";
import { lstatSync, readFileSync } from "node:fs";
import { type Row, type Unit, unitOf } from "../split/pack.ts";
import { join } from "node:path";
import { langFor } from "../lang.ts";

/** What starts a shown line that names the symbol. */
export const MENTION_MARK = "> ";
/** What starts every other shown line: as wide as the mark, so the code keeps its indentation. */
export const NO_MARK = "  ";

interface FileCallerUnitsOptions {
  text: string;
  name: string;
  /** Lines of the symbol's own definitions: a mention there is not a call site. */
  skip: Span[];
}

/**
 * The call-site units of one file, ascending by first line; `[]` when no grammar covers it or nothing names `name`.
 * A mention inside a `skip` definition is not a call site, but its line still shows in a unit as plain code. Two
 * enclosures merge into one unit, from the least start to the greatest end, when their lines overlap or when a name
 * of each has the same text before its first `::` (the name a scope gives both, so no two chunks share it).
 */
export async function fileCallerUnits(file: string, options: FileCallerUnitsOptions): Promise<Unit[]> {
  const offsets = await mentionOffsets(file, { text: options.text, name: options.name });
  if (!offsets) return [];
  const entities = (await extract(file, options.text)) ?? [];
  const definitions = definitionRanges(options.text, { entities, name: options.name, skip: options.skip });
  const shownLines = new Set<number>();
  for (const offset of offsets) {
    const line = lineAt(options.text, { offset });
    const isSkippedMention = definitions.length > 0
      ? definitions.some((range) => range.start <= offset && offset < range.end)
      : isSkipped(line, { skip: options.skip });
    if (!isSkippedMention) shownLines.add(line);
  }
  const shown = [...shownLines].sort((a, b) => a - b);
  const marked = new Set(shown);
  const enclosures: Enclosure[] = [];
  for (const line of shown) {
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

interface IsSkippedOptions {
  skip: Span[];
}

function isSkipped(line: number, options: IsSkippedOptions): boolean {
  return options.skip.some((span) => span.start <= line && line <= span.end);
}

interface DefinitionRangesOptions {
  entities: Entity[];
  name: string;
  skip: Span[];
}

/** Character ranges of the symbol's own definitions: top-level entities named `name` that start on a skipped line. */
function definitionRanges(text: string, options: DefinitionRangesOptions): { start: number; end: number }[] {
  const ranges: { start: number; end: number }[] = [];
  for (const entity of options.entities) {
    const isTopLevel = entity.parent === null && entity.path !== "<top-level>";
    const isNamed = entity.name === options.name;
    const isDefinition = isTopLevel && isNamed;
    const onSkipped = isSkipped(entity.startLine, { skip: options.skip });
    if (!isDefinition || !onSkipped) continue;
    const start = text.indexOf(entity.text, lineStartOffset(text, { line: entity.startLine }));
    if (start !== -1) ranges.push({ start, end: start + entity.text.length });
  }
  return ranges;
}

/** The character offset where 1-based `line` starts. */
interface LineStartOffsetOptions {
  line: number;
}

function lineStartOffset(text: string, options: LineStartOffsetOptions): number {
  let offset = 0;
  for (let row = 1; row < options.line; row++) offset = text.indexOf("\n", offset) + 1;
  return offset;
}

/** The 1-based line holding the character at `offset`. */
interface LineAtOptions {
  offset: number;
}

function lineAt(text: string, options: LineAtOptions): number {
  let line = 1;
  for (let index = 0; index < options.offset; index++) if (text[index] === "\n") line++;
  return line;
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

interface CallerUnitsOptions {
  symbol: SymbolRef;
  /** `--path` globs, compiled; empty searches every file. */
  patterns: RegExp[];
}

export type CallerUnits = { ok: true; units: Unit[] } | { ok: false; message: string };

/**
 * Every call site of `symbol` in the repository holding `repo`, the units of each searched file in file order.
 * Refused when `symbol.file` is not a regular file the repository lists, or when `definitionsOf` refuses it.
 */
export async function callerUnits(repo: string, options: CallerUnitsOptions): Promise<CallerUnits> {
  const top = git(repo, ["rev-parse", "--show-toplevel"]);
  const listed = git(repo, ["ls-files", "-z", "--full-name", "--cached", "--others", "--exclude-standard", "--", ":/"]);
  const files = [...new Set(listed.split("\0").filter(Boolean))].sort();
  const { symbol } = options;
  const notListed: CallerUnits = { ok: false, message: `--symbol ${symbol.file}: no such file in the repository` };
  if (!files.includes(symbol.file) || !isRegularFile(join(top, symbol.file))) return notListed;
  const symbolText = readFileSync(join(top, symbol.file), "utf8");
  const definitions = await definitionsOf(symbol, { text: symbolText });
  if (!definitions.ok) return { ok: false, message: definitions.message };
  const searched: { file: string; text: string }[] = [];
  for (const file of files) {
    const isGlob = /[*?]/.test(file);
    if (isGlob || ignored(file)) continue;
    const absolute = join(top, file);
    if (!isRegularFile(absolute) || !langFor(file)) continue;
    if (options.patterns.length > 0 && !options.patterns.some((pattern) => pattern.test(file))) continue;
    const text = readFileSync(absolute, "utf8");
    if (text.includes("\0") || !text.includes(symbol.name)) continue;
    searched.push({ file, text });
  }
  const perFile = await Promise.all(
    searched.map(({ file, text }) => {
      const skip = file === symbol.file ? definitions.spans : [];
      return fileCallerUnits(file, { text, name: symbol.name, skip });
    }),
  );
  return { ok: true, units: perFile.flat() };
}

function isRegularFile(path: string): boolean {
  return lstatSync(path, { throwIfNoEntry: false })?.isFile() === true;
}
