// `split implement --match`: only the top-level entities still to be written are work; the rest of their file is context.
import type { Context, Row, Unit } from "../split/pack.ts";
import { unitOf } from "../split/pack.ts";
import { extract, syntaxTree } from "../entities.ts";
import type { Entity } from "../entities.ts";
import { langFor } from "../lang.ts";
import type { Node } from "web-tree-sitter";
import { commentStart, floorOf, LINK_TAG } from "./header.ts";
import { contextOf, importContextOf } from "./context.ts";
import type { ImportStatement } from "./context.ts";
import { importBindings, importedDeclarations, type RepoSource } from "./imported.ts";

export interface MatchOptions {
  /** The file's text. */
  text: string;
  /** `--match` patterns; an entity is selected when any of them matches its text. */
  match: RegExp[];
  /** The repository, to show what a unit uses from its other files; absent, only the file's own declarations show. */
  source?: RepoSource;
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
  /** The names each 1-based line uses outside the import statements; empty when the file has no parse tree. */
  usesByLine: Map<number, Set<string>>;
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
  const facts = await treeFactsOf(file, { text: options.text });
  const scan: Scan = { entities, lines: linesOf(options.text), imports: facts.imports, usesByLine: facts.usesByLine };
  const named = entities.filter((entity) => entity.parent === null && entity.path !== TOP_LEVEL);
  const topLevel = named.sort((left, right) => left.startLine - right.startLine);
  const groups: Group[] = [];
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
    if (group !== undefined) groups.push(group);
    group = { members: [entity], start, end: entity.endLine };
  }
  if (group !== undefined) groups.push(group);
  const { source } = options;
  const bindings = source !== undefined && groups.length > 0 ? await importBindings(file, { text: options.text }) : [];
  const units = await Promise.all(groups.map(async (each) => {
    const { unit, used } = unitFor(file, { group: each, scan });
    if (source === undefined || bindings.length === 0) return unit;
    const imported = await importedDeclarations(used, { file, bindings, source });
    return imported.length > 0 ? { ...unit, context: [...(unit.context ?? []), ...imported] } : unit;
  }));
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

interface UnitAndUses {
  unit: Unit;
  /** The names its lines, and the declarations of its file shown beside it, use. */
  used: Set<string>;
}

function unitFor(file: string, options: UnitForOptions): UnitAndUses {
  const { group, scan } = options;
  const rows: Row[] = [];
  for (let line = group.start; line <= group.end; line += 1) rows.push({ text: scan.lines[line - 1] ?? "", line });
  const spans: Record<string, { start: number; end: number }> = {};
  for (const member of group.members) spans[member.path] = { start: member.startLine, end: member.endLine };
  const parts: Omit<Unit, "tokens"> = { file, rows, entities: group.members.map((member) => member.path), spans };
  const declarations = contextFor(group.members, scan);
  const lines: number[] = [];
  for (const row of rows) if (row.line !== undefined) lines.push(row.line);
  for (const entry of declarations) {
    for (const row of entry.rows) if (row.line !== undefined) lines.push(row.line);
  }
  const used = usedOn(scan.usesByLine, { lines });
  const context = [...importContextOf(used, scan), ...declarations];
  if (context.length > 0) parts.context = context;
  return { unit: unitOf(parts), used };
}

/** The names used on any of `options.lines`, per `usesByLine`. */
function usedOn(usesByLine: Map<number, Set<string>>, options: UsedOnOptions): Set<string> {
  const used = new Set<string>();
  for (const line of options.lines) {
    for (const name of usesByLine.get(line) ?? []) used.add(name);
  }
  return used;
}

interface UsedOnOptions {
  lines: number[];
}

interface TreeFactsOptions {
  text: string;
}

interface TreeFacts {
  /** The top-level import statements that bind names, in line order. */
  imports: ImportStatement[];
  /** The names each 1-based line uses, outside those import statements. */
  usesByLine: Map<number, Set<string>>;
}

const USE_TYPES = ["identifier", "type_identifier", "shorthand_property_identifier"];

/**
 * The import statements of `file` that bind names (a re-export and a side-effect import bind none), and the names each line
 * uses outside them. Both are empty when `file` has no parse tree.
 */
async function treeFactsOf(file: string, options: TreeFactsOptions): Promise<TreeFacts> {
  const spec = langFor(file);
  const tree = await syntaxTree(file, { text: options.text });
  const facts: TreeFacts = { imports: [], usesByLine: new Map() };
  if (spec === undefined || tree === undefined) return facts;
  for (const node of tree.rootNode.children) {
    if (spec.importStatement(node) && !node.type.startsWith("export")) {
      const wildcard = node.children.some((child) => child.type === "wildcard_import");
      facts.imports.push({ startLine: node.startPosition.row + 1, endLine: node.endPosition.row + 1, names: namesIn(node), wildcard });
      continue;
    }
    for (const named of node.descendantsOfType([...USE_TYPES, "comment"])) {
      if (named.type === "comment") {
        addLinkUses(named, facts.usesByLine);
        continue;
      }
      if (isNameOfMember(named)) continue;
      addUse(facts.usesByLine, { name: named.text, line: named.startPosition.row + 1 });
    }
  }
  return facts;
}

interface AddUseOptions {
  name: string;
  line: number;
}

/** Records `options.name` as used on `options.line`. */
function addUse(usesByLine: Map<number, Set<string>>, options: AddUseOptions): void {
  const names = usesByLine.get(options.line) ?? new Set<string>();
  names.add(options.name);
  usesByLine.set(options.line, names);
}

/** Records the first identifier of each `{@link X}` in a doc comment as a use on the line where it appears. A plain comment is not a use. */
function addLinkUses(comment: Node, usesByLine: Map<number, Set<string>>): void {
  if (!comment.text.startsWith("/**")) return;
  for (const match of comment.text.matchAll(LINK_TAG)) {
    const newlines = comment.text.slice(0, match.index).split("\n").length - 1;
    addUse(usesByLine, { name: match[1], line: comment.startPosition.row + 1 + newlines });
  }
}

/**
 * Whether `node` is the attribute of a Python `obj.attr`, the name of a Python keyword argument, or the name of a
 * TypeScript qualified type `ns.Format`: not a use of a bare name.
 */
function isNameOfMember(node: Node): boolean {
  const parent = node.parent;
  if (parent === null) return false;
  if (parent.type === "attribute") return parent.childForFieldName("attribute")?.id === node.id;
  if (parent.type === "keyword_argument") return parent.childForFieldName("name")?.id === node.id;
  if (parent.type === "nested_type_identifier") return parent.childForFieldName("name")?.id === node.id;
  return false;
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
