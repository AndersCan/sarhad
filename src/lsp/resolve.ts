import { fileURLToPath, pathToFileURL } from "node:url";
import { mentionCountOutsideComments, mentionedOutsideComments, mentionOffsets } from "../callers/mentions.ts";
import type { Session } from "./session.ts";

/** Where a changed entity is declared in the current tree: an absolute path and its 1-based line span. */
export interface Declaration {
  file: string;
  startLine: number;
  endLine: number;
}

export interface NamesOtherSymbolOptions {
  session: Session;
  /** The absolute path of a file whose text names the entity. */
  file: string;
  text: string;
  name: string;
  declaration: Declaration;
  /** Resolves symlinks, so a path the server answers and the declaration's path compare as one file. */
  realPath: (path: string) => string;
  /** Files already opened on this session: each is sent with didOpen once. */
  opened: Set<string>;
}

/**
 * True only when the language server resolves every identifier named `name` in `file` to a definition
 * outside the declaration, or when the name appears only in comments. Any doubt is false and keeps the hint, including
 * no identifier at all when the name also appears outside comments: `m["parse"]()` uses it.
 */
export async function namesOtherSymbol(options: NamesOtherSymbolOptions): Promise<boolean> {
  const offsets = await mentionOffsets(options.file, { text: options.text, name: options.name });
  if (!offsets) return false;
  if (offsets.length === 0) {
    const outside = await mentionedOutsideComments(options.file, { text: options.text, name: options.name });
    return outside === false;
  }
  const named = await mentionCountOutsideComments(options.file, { text: options.text, name: options.name });
  if (named === undefined || named > offsets.length) return false;
  const uri = pathToFileURL(options.file).href;
  if (!options.opened.has(uri)) {
    options.opened.add(uri);
    options.session.notify("textDocument/didOpen", {
      params: { textDocument: { uri, languageId: "typescript", version: 1, text: options.text } },
    });
  }
  for (const offset of offsets) {
    const position = positionAt(options.text, { offset });
    const answer = await options.session.request("textDocument/definition", {
      params: { textDocument: { uri }, position },
    });
    const targets = definitionTargets(answer);
    if (targets.length === 0) return false;
    for (const target of targets) {
      if (isInDeclaration(target, { declaration: options.declaration, realPath: options.realPath })) return false;
    }
  }
  return true;
}

interface PositionOptions {
  offset: number;
}

/** The 0-based line and character of a UTF-16 offset in `text`. */
function positionAt(text: string, options: PositionOptions): { line: number; character: number } {
  const lines = text.slice(0, options.offset).split("\n");
  const lastLine = lines[lines.length - 1] ?? "";
  return { line: lines.length - 1, character: lastLine.length };
}

interface DefinitionTarget {
  uri: string;
  /** 0-based line where the target starts. */
  line: number;
}

/** The targets of a definition answer: a Location, a Location[] or a LocationLink[]; none when empty or null. */
function definitionTargets(answer: unknown): DefinitionTarget[] {
  const items: unknown[] = Array.isArray(answer) ? answer : [answer];
  const targets: DefinitionTarget[] = [];
  for (const item of items) {
    const target = toTarget(item);
    if (target) targets.push(target);
  }
  return targets;
}

/** A target from a Location (`uri`, `range`) or LocationLink (`targetUri`, `targetSelectionRange` or `targetRange`). */
function toTarget(item: unknown): DefinitionTarget | undefined {
  const uri = fieldOf(item, { key: "targetUri" }) ?? fieldOf(item, { key: "uri" });
  const range = fieldOf(item, { key: "targetSelectionRange" }) ?? fieldOf(item, { key: "targetRange" }) ?? fieldOf(item, { key: "range" });
  const line = fieldOf(fieldOf(range, { key: "start" }), { key: "line" });
  if (typeof uri !== "string" || typeof line !== "number") return undefined;
  return { uri, line };
}

interface FieldOfOptions {
  key: string;
}

/** The named field of an untyped value, or undefined when the value is not an object. */
function fieldOf(value: unknown, options: FieldOfOptions): unknown {
  if (!(value instanceof Object)) return undefined;
  const record: Partial<Record<string, unknown>> = { ...value };
  return record[options.key];
}

interface IsInDeclarationOptions {
  declaration: Declaration;
  realPath: (path: string) => string;
}

function isInDeclaration(target: DefinitionTarget, options: IsInDeclarationOptions): boolean {
  if (!target.uri.startsWith("file:")) return false;
  if (options.realPath(fileURLToPath(target.uri)) !== options.realPath(options.declaration.file)) return false;
  const oneBasedLine = target.line + 1;
  return oneBasedLine >= options.declaration.startLine && oneBasedLine <= options.declaration.endLine;
}
