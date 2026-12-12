// Asks a TypeScript language server where one declaration is referenced and called.
import { pathToFileURL } from "node:url";
import type { Session } from "./session.ts";

/** A 0-based line and UTF-16 character, as LSP positions are. */
export interface Position {
  line: number;
  character: number;
}

/** A place the server named: a URI as the server wrote it, and the start of the range there. */
export interface Site extends Position {
  uri: string;
}

/** What the server answered, unfiltered. */
export interface ServerSites {
  /** `textDocument/references` with the declaration included. */
  references: Site[];
  /** The start of every `fromRanges` entry of every `callHierarchy/incomingCalls` answer. */
  calls: Site[];
}

/** A file the server is shown: its absolute path and its text. */
export interface OpenFile {
  path: string;
  text: string;
}

export interface AskServerOptions {
  /** Every file the server should see, the declaration's own file among them. */
  files: OpenFile[];
  /** The absolute path of the declaration's file. */
  path: string;
  /** The position of the declaration's name in that file, one per definition. */
  positions: Position[];
}

/**
 * Opens every file, then asks for the references and incoming calls at each position in turn.
 * Resolves undefined as soon as the server gives no answer; sites are kept in request order.
 */
export async function askServer(session: Session, options: AskServerOptions): Promise<ServerSites | undefined> {
  for (const file of options.files) {
    session.notify("textDocument/didOpen", {
      params: {
        textDocument: {
          uri: pathToFileURL(file.path).href,
          languageId: languageIdOf(file.path),
          version: 1,
          text: file.text,
        },
      },
    });
  }
  const uri = pathToFileURL(options.path).href;
  const result: ServerSites = { references: [], calls: [] };
  for (const position of options.positions) {
    const references = await session.request("textDocument/references", {
      params: { textDocument: { uri }, position, context: { includeDeclaration: true } },
    });
    if (references === undefined) return undefined;
    result.references.push(...referenceSites(references));
    const prepared = await session.request("textDocument/prepareCallHierarchy", {
      params: { textDocument: { uri }, position },
    });
    if (prepared === undefined) return undefined;
    for (const callItem of arrayOf(prepared)) {
      const incoming = await session.request("callHierarchy/incomingCalls", { params: { item: callItem } });
      if (incoming === undefined) return undefined;
      for (const call of arrayOf(incoming)) {
        result.calls.push(...incomingSites(call));
      }
    }
  }
  return result;
}

function languageIdOf(path: string): string {
  return path.endsWith(".tsx") ? "typescriptreact" : "typescript";
}

function arrayOf(answer: unknown): unknown[] {
  return Array.isArray(answer) ? answer : [];
}

function referenceSites(answer: unknown): Site[] {
  const sites: Site[] = [];
  for (const element of arrayOf(answer)) {
    const site = referenceSite(element);
    if (site !== undefined) sites.push(site);
  }
  return sites;
}

function referenceSite(element: unknown): Site | undefined {
  if (!(element instanceof Object) || !("range" in element)) return undefined;
  const uri = uriOf(element);
  if (uri === undefined) return undefined;
  return siteAt({ uri, start: startOf(element.range) });
}

function incomingSites(call: unknown): Site[] {
  const uri = uriOf(fieldOf(call, { key: "from" }));
  const ranges = fieldOf(call, { key: "fromRanges" });
  if (uri === undefined || !Array.isArray(ranges)) return [];
  const sites: Site[] = [];
  for (const range of ranges) {
    const site = siteAt({ uri, start: startOf(range) });
    if (site !== undefined) sites.push(site);
  }
  return sites;
}

function uriOf(value: unknown): string | undefined {
  if (!(value instanceof Object) || !("uri" in value)) return undefined;
  return typeof value.uri === "string" ? value.uri : undefined;
}

function startOf(range: unknown): Position | undefined {
  if (!(range instanceof Object) || !("start" in range)) return undefined;
  return indexPosition(range.start);
}

function indexPosition(value: unknown): Position | undefined {
  const line = fieldOf(value, { key: "line" });
  const character = fieldOf(value, { key: "character" });
  if (!isIndex(line) || !isIndex(character)) return undefined;
  return { line, character };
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

function isIndex(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

interface SiteAtOptions {
  uri: string;
  start: Position | undefined;
}

function siteAt(options: SiteAtOptions): Site | undefined {
  if (options.start === undefined) return undefined;
  return { uri: options.uri, line: options.start.line, character: options.start.character };
}
