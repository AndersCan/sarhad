// `split implement --match`: only the top-level entities still to be written are work; the rest of their file is context.
import type { Context, Row, Unit } from "../split/pack.ts";
import { unitOf } from "../split/pack.ts";
import { extract, syntaxTree } from "../entities.ts";
import type { Entity } from "../entities.ts";
import { langFor } from "../lang.ts";
import type { Node } from "web-tree-sitter";
import { commentStart, floorOf } from "./header.ts";
import { contextOf, importContextOf } from "./context.ts";
import type { ImportStatement } from "./context.ts";

export interface MatchOptions {
  /** The file's text. */
  text: string;
  /** `--match` patterns; an entity is selected when any of them matches its text. */
  match: RegExp[];
}

export interface Matched {
  units: Unit[];
  /** One per line of code outside every top-level entity that a pattern matches: such code cannot be a unit. */
  warnings: string[];
}

const TOP_LEVEL = "<top-level>";

interface Scan {
  entities: Entity[];
  lines: string[];
  imports: ImportStatement[];
}

interface StrayOptions extends Scan {
  match: RegExp[];
}

interface Group {
  members: Entity[];
  start: number;
  end: number;
}

/**
 * Units for the top-level entities of `file` that `options.match` selects: one per run of them, in line order, plus a
 * warning per matched line outside every entity. Empty text, or text `extract` cannot parse, gives nothing. A unit's
 * `context` (declarations and imports it names, not counted in `tokens`) is set only when non-empty. Resets each
 * pattern's `lastIndex` before testing it.
 */
export async function matchedUnits(file: string, options: MatchOptions): Promise<Matched> {
  if (options.text === "") return { units: [], warnings: [] };
  const entities = await extract(file, options.text);
  if (entities === null) return { units: [], warnings: [] };
  const imports = await importStatementsOf(file, { text: options.text });
  const scan: Scan = { entities, lines: linesOf(options.text), imports };
  const named = entities.filter((entity) => entity.parent === null && entity.path !== TOP_LEVEL);
  const topLevel = named.sort((left, right) => left.startLine - right.startLine);
  const units: Unit[] = [];
  let group: Group | undefined;
  for (const [index, entity] of topLevel.entries()) {
    if (!matchesAny(options.match, { text: entity.text })) continue;
    const start = firstLineOf(topLevel, { index, scan });
    if (group !== undefined && start <= group.end) {
      group.members.push(entity);
      group.start = Math.min(group.start, start);
      group.end = Math.max(group.end, entity.endLine);
      continue;
    }
    if (group !== undefined) units.push(unitFor(file, { group, scan }));
    group = { members: [entity], start, end: entity.endLine };
  }
  if (group !== undefined) units.push(unitFor(file, { group, scan }));
  return { units, warnings: strayWarnings(file, { ...scan, match: options.match }) };
}

function linesOf(text: string): string[] {
  const lines = text.split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  return lines;
}

interface MatchesAnyOptions {
  text: string;
}

function matchesAny(patterns: RegExp[], options: MatchesAnyOptions): boolean {
  return patterns.some((pattern) => {
    pattern.lastIndex = 0;
    return pattern.test(options.text);
  });
}

interface FirstLineOfOptions {
  index: number;
  scan: Scan;
}

/** First line of an entity's shown lines: its comment block, or the first of its overload signatures before it. */
function firstLineOf(topLevel: Entity[], options: FirstLineOfOptions): number {
  const entity = topLevel[options.index];
  let declaration = entity.startLine;
  for (let previous = options.index - 1; previous >= 0 && topLevel[previous].name === entity.name; previous -= 1) {
    declaration = topLevel[previous].startLine;
  }
  return commentStart(options.scan.lines, { line: declaration, floor: floorOf(declaration, { entities: options.scan.entities }) });
}

interface UnitForOptions {
  group: Group;
  scan: Scan;
}

function unitFor(file: string, options: UnitForOptions): Unit {
  const { group, scan } = options;
  const rows: Row[] = [];
  for (let line = group.start; line <= group.end; line += 1) rows.push({ text: scan.lines[line - 1] ?? "", line });
  const spans: Record<string, { start: number; end: number }> = {};
  for (const member of group.members) spans[member.path] = { start: member.startLine, end: member.endLine };
  const parts: Omit<Unit, "tokens"> = { file, rows, entities: group.members.map((member) => member.path), spans };
  const declarations = contextFor(group.members, scan);
  const texts = group.members.map((member) => member.text);
  for (const entry of declarations) {
    const rowTexts: string[] = [];
    for (const row of entry.rows) rowTexts.push(row.text);
    texts.push(rowTexts.join("\n"));
  }
  const context = [...importContextOf(texts, scan), ...declarations];
  if (context.length > 0) parts.context = context;
  return unitOf(parts);
}

interface ImportStatementsOptions {
  text: string;
}

/** The top-level import statements of `file` that bind names, in line order; a re-export and a side-effect import bind none. */
async function importStatementsOf(file: string, options: ImportStatementsOptions): Promise<ImportStatement[]> {
  const spec = langFor(file);
  const tree = await syntaxTree(file, { text: options.text });
  if (spec === undefined || tree === undefined) return [];
  const statements: ImportStatement[] = [];
  for (const node of tree.rootNode.children) {
    if (!spec.importStatement(node) || node.type.startsWith("export")) continue;
    statements.push({ startLine: node.startPosition.row + 1, endLine: node.endPosition.row + 1, names: namesIn(node) });
  }
  return statements;
}

/** The text of every identifier and type identifier under `node`. */
function namesIn(node: Node): string[] {
  return node.descendantsOfType(["identifier", "type_identifier"]).map((named) => named.text);
}

/** The context entries of the members, one per name, minus names the unit holds, in line order. */
function contextFor(members: Entity[], options: Scan): Context[] {
  const held = new Set(members.map((member) => member.path));
  const byName = new Map<string, Context>();
  for (const member of members) {
    for (const entry of contextOf(member, options)) {
      if (held.has(entry.name) || byName.has(entry.name)) continue;
      byName.set(entry.name, entry);
    }
  }
  return [...byName.values()].sort((left, right) => firstRowLine(left) - firstRowLine(right));
}

function firstRowLine(entry: Context): number {
  return entry.rows[0]?.line ?? 0;
}

function strayWarnings(file: string, options: StrayOptions): string[] {
  const top = options.entities.find((entity) => entity.path === TOP_LEVEL);
  const numbers = [...new Set(top?.lines ?? [])].sort((left, right) => left - right);
  const warnings: string[] = [];
  for (const line of numbers) {
    if (!matchesAny(options.match, { text: options.lines[line - 1] ?? "" })) continue;
    warnings.push(
      `${file}:${line}: --match matches code outside any top-level entity (an anonymous default export or a top-level statement); it is not split`,
    );
  }
  return warnings;
}
