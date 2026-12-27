// The declarations an entity being filled names in its own file, shown beside it so its agent need not hunt for them.
import type { Context, Row, Unit } from "../split/pack.ts";
import { fenceFor } from "../split/pack.ts";
import type { Entity } from "../entities.ts";
import { commentStart, floorOf, headerSpan, LINK_TAG } from "./header.ts";

export interface FileOptions {
  /** Every entity `extract` found in the file, members and `<top-level>` included. */
  entities: Entity[];
  /** The file's lines, `lines[0]` being line 1: the text split on `\n`, a final empty string dropped, any `\r` kept. */
  lines: string[];
}

const TOP_LEVEL = "<top-level>";

/** The rows showing a top-level declaration: its comment block and its shown lines, each line once, in order. */
export function declarationRows(entity: Entity, options: FileOptions): Row[] {
  const commentTop = commentStart(options.lines, { line: entity.startLine, floor: floorOf(entity.startLine, options) });
  const numbers = new Set<number>(rangeOf(commentTop, { end: entity.startLine - 1 }));
  for (const line of declarationLines(entity, options)) numbers.add(line);
  const sorted = [...numbers].sort((left, right) => left - right);
  const rows: Row[] = [];
  for (const line of sorted) rows.push({ text: options.lines[line - 1] ?? "", line });
  return rows;
}

/** The lines of a declaration other than its comment block, per its kind. */
function declarationLines(entity: Entity, options: FileOptions): number[] {
  switch (entity.kind) {
    case "interface":
    case "type":
    case "enum":
      return rangeOf(entity.startLine, { end: entity.endLine });
    case "class":
      return classLines(entity, options);
    case "variable":
      return variableLines(entity);
    default:
      return spanLines(headerSpan(entity));
  }
}

function classLines(entity: Entity, options: FileOptions): number[] {
  const lines = spanLines(headerSpan(entity));
  for (const member of options.entities) {
    if (member.parent !== entity.path) continue;
    for (const line of spanLines(headerSpan(member))) lines.push(line);
  }
  const endText = (options.lines[entity.endLine - 1] ?? "").trim();
  if (/^[};]+$/.test(endText)) lines.push(entity.endLine);
  return lines;
}

function variableLines(entity: Entity): number[] {
  const index = entity.text.split("\n").findIndex((line) => line.includes("=>") || /[{[]$/.test(line.trim()));
  return rangeOf(entity.startLine, { end: index === -1 ? entity.startLine : entity.startLine + index });
}

interface Span {
  startLine: number;
  endLine: number;
}

function spanLines(span: Span): number[] {
  return rangeOf(span.startLine, { end: span.endLine });
}

interface RangeOptions {
  end: number;
}

function rangeOf(start: number, options: RangeOptions): number[] {
  const numbers: number[] = [];
  for (let line = start; line <= options.end; line += 1) numbers.push(line);
  return numbers;
}

/** The other top-level declarations of `selected`'s file that its text names, by start line, each with its rows. */
export function contextOf(selected: Entity, options: FileOptions): Context[] {
  const found: Context[] = [];
  const linked = linkTargetsIn(docCommentOf(selected, options));
  const byStart = [...options.entities].sort((left, right) => left.startLine - right.startLine);
  for (const candidate of byStart) {
    const isOther = candidate.parent === null && candidate.path !== TOP_LEVEL;
    if (!isOther || candidate.name === selected.name) continue;
    if (!isNamedIn(selected.text, { name: candidate.name }) && !linked.has(candidate.name)) continue;
    found.push({ name: candidate.path, rows: declarationRows(candidate, options) });
  }
  return found;
}

// A doc comment: from a `/**` that starts its line to the end of that comment.
const DOC_COMMENT = /^[ \t]*\/\*\*(?!\/)[\s\S]*?\*\//gm;

/** The doc comments in the comment block directly above `selected`, or "" when it has none. Line comments and plain blocks between them are left out. */
function docCommentOf(selected: Entity, options: FileOptions): string {
  const top = commentStart(options.lines, { line: selected.startLine, floor: floorOf(selected.startLine, options) });
  const comments = options.lines.slice(top - 1, selected.startLine - 1);
  const text = comments.join("\n");
  const docs: string[] = [];
  for (const [doc] of text.matchAll(DOC_COMMENT)) docs.push(doc);
  return docs.join("\n");
}

/** The first identifier of each `{@link X}` in `text`. */
function linkTargetsIn(text: string): Set<string> {
  return new Set([...text.matchAll(LINK_TAG)].map((match) => match[1]));
}

interface IsNamedInOptions {
  name: string;
}

/** Whether `options.name` occurs in `text` with no identifier character right before or after it. */
function isNamedIn(text: string, options: IsNamedInOptions): boolean {
  const { name } = options;
  if (name.length === 0) return false;
  for (let index = text.indexOf(name); index !== -1; index = text.indexOf(name, index + 1)) {
    const before = [...text.slice(Math.max(0, index - 2), index)].at(-1);
    const after = [...text.slice(index + name.length, index + name.length + 2)][0];
    if (!isIdentifierChar(before) && !isIdentifierChar(after)) return true;
  }
  return false;
}

function isIdentifierChar(char: string | undefined): boolean {
  return char !== undefined && /[\p{ID_Continue}$]/u.test(char);
}

/** A top-level import statement of a file: its lines, and the names it binds. */
export interface ImportStatement {
  startLine: number;
  endLine: number;
  names: string[];
  /** Whether it is a wildcard import (`from x import *`), which binds names we cannot list, so it counts as used by every unit. */
  wildcard?: boolean;
}

export interface ImportContextOptions {
  /** The file's import statements, in line order. */
  imports: ImportStatement[];
  /** The file's lines, `lines[0]` being line 1. */
  lines: string[];
}

/**
 * Groups the import statements (in line order) whose line ranges share a line: `import os; import sys` is one group, and so is
 * `import { a } from "./a.ts"; import {` followed by its own lines. A group spans the union of its lines and binds the union of its names.
 */
function importGroupsOf(imports: ImportStatement[]): ImportStatement[] {
  const groups: ImportStatement[] = [];
  for (const statement of imports) {
    const last = groups.at(-1);
    if (last !== undefined && statement.startLine <= last.endLine) {
      last.endLine = Math.max(last.endLine, statement.endLine);
      last.names = [...last.names, ...statement.names];
      last.wildcard = last.wildcard === true || statement.wildcard === true;
    } else {
      groups.push({ startLine: statement.startLine, endLine: statement.endLine, names: [...statement.names], wildcard: statement.wildcard });
    }
  }
  return groups;
}

/**
 * One context entry per import group (see `importGroupsOf`) that binds a name in `used` (the names a unit uses), in line order, with every line of the group once.
 * Named by the group's start line, so one `import:<line>` key always holds the same rows in every unit that shows it.
 */
export function importContextOf(used: Set<string>, options: ImportContextOptions): Context[] {
  const found: Context[] = [];
  for (const group of importGroupsOf(options.imports)) {
    const isUsed = group.wildcard === true || group.names.some((name) => used.has(name));
    if (!isUsed) continue;
    const rows: Context["rows"] = [];
    for (let line = group.startLine; line <= group.endLine; line += 1) {
      rows.push({ text: options.lines[line - 1] ?? "", line });
    }
    found.push({ name: `import:${group.startLine}`, rows, import: true });
  }
  return found;
}

export interface ContextTextOptions {
  /** `<file>\0<name>` of every entity and context entry the chunk shows already. */
  shown: Set<string>;
}

interface ContextKeyOptions {
  entry: Context;
}

/** The key of a context entry in `ContextTextOptions.shown`: the file that declares it and its name. */
export function contextKey(unit: Unit, options: ContextKeyOptions): string {
  const { entry } = options;
  const file = entry.from ?? unit.file;
  return `${file}\0${entry.name}`;
}

/** The markdown showing a unit's context entries not already shown, one block per file, or `""` when none are left. */
export function contextText(unit: Unit, options: ContextTextOptions): string {
  const kept = (unit.context ?? []).filter((entry) => !options.shown.has(contextKey(unit, { entry })));
  const blocks: string[] = [];
  for (const [file, entries] of Map.groupBy(kept, (entry) => entry.from ?? unit.file)) blocks.push(contextBlock(entries, { file }));
  return blocks.join("\n\n");
}

interface ContextBlockOptions {
  file: string;
}

function contextBlock(kept: Context[], options: ContextBlockOptions): string {
  const importBodies: string[] = [];
  const bodies: string[] = [];
  const names: string[] = [];
  for (const entry of kept) {
    const rowTexts: string[] = [];
    for (const row of entry.rows) rowTexts.push(row.text);
    if (entry.import === true) {
      importBodies.push(rowTexts.join("\n"));
      continue;
    }
    bodies.push(rowTexts.join("\n"));
    names.push(entry.name);
  }
  const headings: string[] = importBodies.length > 0 ? ["imports"] : [];
  const sections: string[] = [];
  if (importBodies.length > 0) sections.push(importBodies.join("\n"));
  if (bodies.length > 0) sections.push(bodies.join("\n\n"));
  const body = sections.join("\n\n");
  const fence = fenceFor(body);
  const heading = [...headings, ...names].join(", ");
  return [`## Context in ${options.file}: ${heading}`, "", fence, body, fence].join("\n");
}
