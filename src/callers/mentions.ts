// Where a file names a symbol, and which top-level code holds each of those lines.
import type { Entity } from "../entities.ts";
import type { Node } from "web-tree-sitter";
import { syntaxTree } from "../entities.ts";

interface MentionLinesOptions {
  text: string;
  name: string;
}

/**
 * The 1-based lines of `text` that name `name`, ascending and each once; undefined when no grammar covers `file`.
 * Only identifier leaves match, so comments, strings, longer names and other cases never count.
 */
export async function mentionLines(file: string, options: MentionLinesOptions): Promise<number[] | undefined> {
  const tree = await syntaxTree(file, { text: options.text });
  if (!tree) return undefined;
  const rows = new Set<number>();
  collectMentionRows(tree.rootNode, { name: options.name, rows });
  const sorted = [...rows].sort((a, b) => a - b);
  const lines: number[] = [];
  for (const row of sorted) lines.push(row + 1);
  return lines;
}

/** The character offsets in `text` of the identifier leaves that name `name`, ascending; undefined when no grammar covers `file`. */
export async function mentionOffsets(file: string, options: MentionLinesOptions): Promise<number[] | undefined> {
  const tree = await syntaxTree(file, { text: options.text });
  if (!tree) return undefined;
  const offsets: number[] = [];
  collectMentionOffsets(tree.rootNode, { name: options.name, offsets });
  return offsets;
}

interface MentionedOutsideCommentsOptions {
  text: string;
  name: string;
}

/**
 * True when a whole-word `name` remains in `text` once every comment is removed, so it is named in code or a string;
 * false when it occurs only in comments; undefined when no grammar covers `file`.
 */
export async function mentionedOutsideComments(file: string, options: MentionedOutsideCommentsOptions): Promise<boolean | undefined> {
  const count = await mentionCountOutsideComments(file, options);
  return count === undefined ? undefined : count > 0;
}

/**
 * How many whole-word occurrences of `name` remain in `text` once every comment is removed: identifier leaves plus
 * any occurrence inside a string or other non-identifier leaf; undefined when no grammar covers `file`.
 */
export async function mentionCountOutsideComments(file: string, options: MentionedOutsideCommentsOptions): Promise<number | undefined> {
  const tree = await syntaxTree(file, { text: options.text });
  if (!tree) return undefined;
  const comments: Node[] = [];
  collectComments(tree.rootNode, { comments });
  let code = "";
  let next = 0;
  for (const comment of comments) {
    const before = options.text.slice(next, comment.startIndex);
    code += `${before} `;
    next = comment.endIndex;
  }
  code += options.text.slice(next);
  return wholeWordIndexes(code, { name: options.name }).length;
}

interface CollectCommentsOptions {
  comments: Node[];
}

function collectComments(node: Node, options: CollectCommentsOptions): void {
  if (node.type === "comment") {
    options.comments.push(node);
    return;
  }
  for (const child of node.children) if (child) collectComments(child, options);
}

interface CollectMentionOffsetsOptions {
  name: string;
  offsets: number[];
}

function collectMentionOffsets(node: Node, options: CollectMentionOffsetsOptions): void {
  if (node.childCount === 0) {
    if (isIdentifierType(node.type) && node.text === options.name) options.offsets.push(node.startIndex);
    if (node.type === "regex_pattern") {
      for (const index of wholeWordIndexes(node.text, { name: options.name })) options.offsets.push(node.startIndex + index);
    }
    return;
  }
  for (const child of node.children) if (child) collectMentionOffsets(child, options);
}

interface CollectMentionRowsOptions {
  name: string;
  rows: Set<number>;
}

function collectMentionRows(node: Node, options: CollectMentionRowsOptions): void {
  if (node.childCount === 0) {
    if (isIdentifierType(node.type) && node.text === options.name) options.rows.add(node.startPosition.row);
    if (node.type === "regex_pattern" && wholeWordIndexes(node.text, { name: options.name }).length > 0) {
      for (let row = node.startPosition.row; row <= node.endPosition.row; row++) options.rows.add(row);
    }
    return;
  }
  for (const child of node.children) if (child) collectMentionRows(child, options);
}

function isIdentifierType(type: string): boolean {
  return type.endsWith("identifier") || type.endsWith("identifier_pattern");
}

interface WholeWordIndexesOptions {
  name: string;
}

/**
 * The indexes in `pattern` where `options.name` occurs as a whole word: not followed by an identifier character, and
 * not preceded by one. An escape such as `\b` or `\w` before the name is a boundary, not part of an identifier.
 */
function wholeWordIndexes(pattern: string, options: WholeWordIndexesOptions): number[] {
  const escaped = options.name.replace(/[$]/g, "\\$");
  const word = new RegExp(`(?:(?<![A-Za-z0-9_$])|(?<=\\\\[A-Za-z]))${escaped}(?![A-Za-z0-9_$])`, "g");
  return [...pattern.matchAll(word)].map((match) => match.index);
}

/** The code around one mention: the top-level entity names it falls in, and the first and last line of that code. */
export interface Enclosure {
  names: string[];
  start: number;
  end: number;
}

interface EnclosingOptions {
  entities: Entity[];
}

/**
 * The top-level code that holds 1-based `line`, from the entities `extract` gives for the file; undefined when
 * nothing holds it. A member's line reports its top-level container, and a line of plain top-level code reports the
 * consecutive run of such lines around it, which stops at any line a top-level entity occupies.
 */
export function enclosing(line: number, options: EnclosingOptions): Enclosure | undefined {
  const tops = options.entities.filter((entity) => entity.parent === null && entity.path !== "<top-level>");
  const holding = tops.filter((entity) => entity.startLine <= line && line <= entity.endLine);
  if (holding.length > 0) {
    const ordered = [...holding].sort((a, b) => a.startLine - b.startLine);
    let end = ordered[0].endLine;
    for (const entity of ordered) end = Math.max(end, entity.endLine);
    return { names: ordered.map((entity) => entity.path), start: ordered[0].startLine, end };
  }
  const lines = options.entities.find((entity) => entity.path === "<top-level>")?.lines;
  if (!lines?.includes(line)) return undefined;
  const free = new Set(lines.filter((row) => !isOccupied(row, { tops })));
  let start = line;
  while (free.has(start - 1)) start--;
  let end = line;
  while (free.has(end + 1)) end++;
  return { names: ["<top-level>"], start, end };
}

interface IsOccupiedOptions {
  tops: Entity[];
}

function isOccupied(row: number, options: IsOccupiedOptions): boolean {
  for (const entity of options.tops) if (entity.startLine <= row && row <= entity.endLine) return true;
  return false;
}
