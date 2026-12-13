// Turns a language server's sites into the lines of each repository file that use a declaration.
import { isAbsolute, relative } from "node:path";
import { fileURLToPath } from "node:url";
import type { Position, ServerSites, Site } from "./callers.ts";
import { syntaxTree } from "../entities.ts";
import type { Span } from "../callers/symbol.ts";

/** The 1-based lines of one file that use the declaration, ascending. */
export interface FileLines {
  file: string;
  lines: number[];
}

/** The lines that use the declaration, or `ok: false` when the server's references do not hold the declaration itself. */
export type CallerLines = { ok: true; files: FileLines[] } | { ok: false };

export interface CallerLinesOptions {
  /** The repository's top, absolute. */
  top: string;
  /** Resolves symlinks, so a path the server answers and `top` compare as one tree. */
  realPath: (path: string) => string;
  /** The files whose lines may be returned, by path from the top with `/` separators, each with its text. */
  texts: Map<string, string>;
  /** The declaration's file, by path from the top. */
  symbolFile: string;
  /** The 1-based, inclusive line spans of the declaration's definitions in `symbolFile`. */
  spans: Span[];
  /** Where each definition's name starts in `symbolFile`, as `declarationPosition` gives it. */
  positions: Position[];
}

/**
 * The sarhad lines of each kept site in `texts`, per file, from the server's references and incoming calls.
 * `{ ok: false }` when no reference names `symbolFile` inside a span: a server that resolved the declaration names it.
 * Sites in comments, imports, re-exports and the top-level statements that hold `positions` are dropped; a file no
 * grammar covers keeps every site.
 */
export async function callerLines(sites: ServerSites, options: CallerLinesOptions): Promise<CallerLines> {
  if (!sites.references.some((site) => namesDeclarationInSpan(site, options))) return { ok: false };
  const byFile = new Map<string, FileCandidates>();
  for (const site of [...sites.references, ...sites.calls]) {
    const kept = keptSite(site, options);
    if (kept === undefined) continue;
    const group = byFile.get(kept.file) ?? { file: kept.file, text: kept.text, candidates: [] };
    group.candidates.push(kept.candidate);
    byFile.set(kept.file, group);
  }
  const names = [...byFile.keys()].sort();
  const groups: FileCandidates[] = [];
  for (const name of names) groups.push(byFile.get(name) ?? { file: name, text: "", candidates: [] });
  const trees = await Promise.all(groups.map((group) => syntaxTree(group.file, { text: group.text })));
  const files: FileLines[] = [];
  for (const [index, group] of groups.entries()) {
    const tree = trees[index];
    const definitions = tree !== undefined && group.file === options.symbolFile ? definitionRanges(tree.rootNode, { text: group.text, positions: options.positions }) : [];
    const lines = new Set<number>();
    for (const candidate of group.candidates) {
      const inDefinition = definitions.some((range) => range.start <= candidate.offset && candidate.offset < range.end);
      const dropped = inDefinition || (tree !== undefined && isInExcludedNode(tree.rootNode, { offset: candidate.offset }));
      if (!dropped) lines.add(candidate.line);
    }
    if (lines.size > 0) files.push({ file: group.file, lines: [...lines].sort((left, right) => left - right) });
  }
  return { ok: true, files };
}

export interface DeclarationPositionOptions {
  /** The file's text. */
  text: string;
  /** The declared name. */
  name: string;
  /** The 1-based, inclusive line span of one definition. */
  span: Span;
}

/**
 * The LSP position of the first identifier leaf named `name` that starts inside `span`, or `undefined` when no grammar
 * covers `file` or no such leaf exists.
 */
export async function declarationPosition(file: string, options: DeclarationPositionOptions): Promise<Position | undefined> {
  const tree = await syntaxTree(file, { text: options.text });
  if (tree === undefined) return undefined;
  const leaf = findNameLeaf(tree.rootNode, options);
  return leaf === undefined ? undefined : positionAt(options.text, { offset: leaf.startIndex });
}

type SyntaxNode = NonNullable<Awaited<ReturnType<typeof syntaxTree>>>["rootNode"];

interface LspLine {
  start: number;
  end: number;
}

interface Candidate {
  line: number;
  offset: number;
}

interface KeptSite {
  file: string;
  text: string;
  candidate: Candidate;
}

interface FileCandidates {
  file: string;
  text: string;
  candidates: Candidate[];
}

const REEXPORT_TYPES = new Set(["export_clause", "*", "namespace_export"]);

function namesDeclarationInSpan(site: Site, options: CallerLinesOptions): boolean {
  if (relativeFile(site.uri, options) !== options.symbolFile) return false;
  const text = options.texts.get(options.symbolFile);
  const line = text === undefined ? site.line + 1 : sarhadLine(text, site);
  return line !== undefined && options.spans.some((span) => isInSpan(line, span));
}

function keptSite(site: Site, options: CallerLinesOptions): KeptSite | undefined {
  const file = relativeFile(site.uri, options);
  if (file === undefined) return undefined;
  const text = options.texts.get(file);
  if (text === undefined) return undefined;
  const offset = offsetOf(text, site);
  if (offset === undefined) return undefined;
  const line = lineOfOffset(text, { offset });
  return { file, text, candidate: { line, offset } };
}

interface DefinitionRangesOptions {
  text: string;
  positions: Position[];
}

/**
 * The character ranges of the top-level statements that hold a definition's name. A statement that declares several
 * variables keeps its sibling declarators out of the definition, so a call inside one of them stays a caller.
 */
function definitionRanges(root: SyntaxNode, options: DefinitionRangesOptions): { start: number; end: number }[] {
  const ranges: { start: number; end: number }[] = [];
  for (const position of options.positions) {
    const offset = offsetOf(options.text, position);
    if (offset === undefined) continue;
    for (const child of root.children) {
      const holds = child !== null && child.startIndex <= offset && offset < child.endIndex;
      if (holds) ranges.push(...definitionSpans(child, { offset }));
    }
  }
  return ranges;
}

/**
 * The ranges of `statement` that belong to the definition at `offset`: the whole statement, minus the other
 * declarators of the declaration that holds the name.
 */
function definitionSpans(statement: SyntaxNode, options: OffsetOptions): { start: number; end: number }[] {
  const whole = [{ start: statement.startIndex, end: statement.endIndex }];
  const holder = declaratorAt(statement, options);
  if (holder === undefined || holder.parent === null) return whole;
  const siblings = holder.parent.children.filter((child) => child?.type === "variable_declarator" && child.id !== holder.id);
  if (siblings.length === 0) return whole;
  const spans: { start: number; end: number }[] = [];
  let cursor = statement.startIndex;
  for (const sibling of siblings) {
    spans.push({ start: cursor, end: sibling.startIndex });
    cursor = sibling.endIndex;
  }
  spans.push({ start: cursor, end: statement.endIndex });
  return spans;
}

/** The variable declarator within `statement` that holds `offset`, if any. */
function declaratorAt(statement: SyntaxNode, options: OffsetOptions): SyntaxNode | undefined {
  for (let node = statement.descendantForIndex(options.offset); node !== null && node.id !== statement.id; node = node.parent) {
    if (node.type === "variable_declarator") return node;
  }
  return undefined;
}

function sarhadLine(text: string, position: Position): number | undefined {
  const offset = offsetOf(text, position);
  return offset === undefined ? undefined : lineOfOffset(text, { offset });
}

interface OffsetOptions {
  offset: number;
}

function lineOfOffset(text: string, options: OffsetOptions): number {
  return text.slice(0, options.offset).split("\n").length;
}

function relativeFile(uri: string, options: CallerLinesOptions): string | undefined {
  if (!uri.startsWith("file:")) return undefined;
  const filePath = filePathOf(uri);
  if (filePath === undefined) return undefined;
  const path = relative(options.realPath(options.top), options.realPath(filePath)).replaceAll("\\", "/");
  const outside = path === ".." || path.startsWith("../") || isAbsolute(path);
  if (path === "" || outside) return undefined;
  return path;
}

function filePathOf(uri: string): string | undefined {
  try {
    return fileURLToPath(uri);
  } catch {
    return undefined;
  }
}

function lspLines(text: string): LspLine[] {
  const lines: LspLine[] = [];
  let start = 0;
  for (const lineBreak of text.matchAll(/\r\n|\r|\n/g)) {
    lines.push({ start, end: lineBreak.index });
    start = lineBreak.index + lineBreak[0].length;
  }
  lines.push({ start, end: text.length });
  return lines;
}

function offsetOf(text: string, position: Position): number | undefined {
  const line = lspLines(text)[position.line];
  if (line === undefined || position.character > line.end - line.start) return undefined;
  return line.start + position.character;
}

function positionAt(text: string, options: OffsetOptions): Position {
  const lines = text.slice(0, options.offset).split(/\r\n|\r|\n/);
  return { line: lines.length - 1, character: (lines[lines.length - 1] ?? "").length };
}

function isInSpan(line: number, span: Span): boolean {
  return span.start <= line && line <= span.end;
}

function isInExcludedNode(node: SyntaxNode, options: OffsetOptions): boolean {
  if (node.startIndex > options.offset || node.endIndex <= options.offset) return false;
  if (isExcludedNode(node)) return true;
  for (const child of node.children) if (child && isInExcludedNode(child, options)) return true;
  return false;
}

function isExcludedNode(node: SyntaxNode): boolean {
  switch (node.type) {
    case "comment":
    case "import_statement":
    case "import_alias":
      return true;
    case "export_statement":
      return isReExport(node) || isBareIdentifierExport(node);
    default:
      return false;
  }
}

function isReExport(node: SyntaxNode): boolean {
  for (const child of node.children) if (child && REEXPORT_TYPES.has(child.type)) return true;
  return false;
}

function isBareIdentifierExport(node: SyntaxNode): boolean {
  const named = node.namedChildren;
  return named.length === 1 && named[0]?.type === "identifier";
}

function findNameLeaf(node: SyntaxNode, options: DeclarationPositionOptions): SyntaxNode | undefined {
  if (node.childCount === 0) return isNameLeaf(node, options) ? node : undefined;
  for (const child of node.children) {
    const found = child ? findNameLeaf(child, options) : undefined;
    if (found !== undefined) return found;
  }
  return undefined;
}

function isNameLeaf(leaf: SyntaxNode, options: DeclarationPositionOptions): boolean {
  return isIdentifierType(leaf.type) && leaf.text === options.name && isInSpan(leaf.startPosition.row + 1, options.span);
}

function isIdentifierType(type: string): boolean {
  return type.endsWith("identifier") || type.endsWith("identifier_pattern");
}
