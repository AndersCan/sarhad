// Finds a symbol's callers by binding, with TypeScript's language server, as split units.
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { askServer, type Position } from "../lsp/callers.ts";
import { callerLines, declarationPosition } from "../lsp/sites.ts";
import type { startServer } from "../lsp/server.ts";
import { git, ignored } from "../git.ts";
import { definitionsOf, type SymbolRef } from "./symbol.ts";
import { fileCallerUnits } from "./units.ts";

export interface CallerUnitsOptions {
  symbol: SymbolRef;
  /** `--path` globs, compiled; empty keeps every file. */
  patterns: RegExp[];
  /** Starts a language server rooted at the repository's top (an absolute path); undefined when none starts. */
  connect: (top: string) => ReturnType<typeof startServer>;
  /** Runs git in `repo` with these arguments and gives its stdout, trimmed; defaults to `git` from src/git.ts. */
  git?: (args: string[]) => string;
  /** Reads a file (absolute path) as UTF-8; defaults to node:fs. */
  readText?: (path: string) => string;
  /** Whether an absolute path is a regular file, a symbolic link counting as none; defaults to node:fs. */
  isFile?: (path: string) => boolean;
  /** Resolves symbolic links in an absolute path; defaults to node:fs `realpathSync.native`. */
  realPath?: (path: string) => string;
}

export type CallerUnits =
  | { ok: true; units: Awaited<ReturnType<typeof fileCallerUnits>>; warnings?: string[] }
  | { ok: false; message: string };

const TYPESCRIPT_FILE = /\.(?:ts|mts|cts|tsx)$/;
const GLOB_CHARACTERS = /[*?]/;
const UNSEEN = "the TypeScript language server does not see the declaration";

/**
 * The caller units of `symbol`, as TypeScript's language server resolves its binding over every TypeScript file the
 * repository lists; only files `patterns` keeps give units. Refused with one line when the symbol is missing, is not
 * TypeScript, or the server does not start, answer or resolve it. The session is always closed.
 */
export async function callerUnits(repo: string, options: CallerUnitsOptions): Promise<CallerUnits> {
  const { symbol } = options;
  const runGit = options.git ?? ((args: string[]) => unsafeGit(repo, { args }));
  const readText = options.readText ?? unsafeReadText;
  const isFile = options.isFile ?? unsafeIsFile;
  const realPath = options.realPath ?? unsafeRealPath;
  const top = runGit(["rev-parse", "--show-toplevel"]);
  const listed = listedNames(runGit(["ls-files", "-z", "--full-name", "--cached", "--others", "--exclude-standard", "--", ":/"]));
  const symbolPath = join(top, symbol.file);
  if (!listed.includes(symbol.file) || !isFile(symbolPath)) {
    return { ok: false, message: `--symbol ${symbol.file}: no such file in the repository` };
  }
  const text = readText(symbolPath);
  const definitions = await definitionsOf(symbol, { text });
  if (!definitions.ok) return definitions;
  if (!TYPESCRIPT_FILE.test(symbol.file)) return refusal(symbol, { reason: `${symbol.file} is not a TypeScript file` });
  const found = await Promise.all(
    definitions.spans.map((span) => declarationPosition(symbol.file, { text, name: symbol.name, span })),
  );
  const positions: Position[] = [];
  for (const position of found) {
    if (position === undefined) return refusal(symbol, { reason: UNSEEN });
    positions.push(position);
  }
  const sources = new Map<string, string>([[symbol.file, text]]);
  const warnings: string[] = [];
  for (const file of listed) {
    if (file === symbol.file) continue;
    if (isGlobSourceName(file)) {
      warnings.push(`${file}: skipped, a file name with * or ? is not supported`);
      continue;
    }
    if (!isSourceName(file)) continue;
    const path = join(top, file);
    if (!isFile(path)) continue;
    const sourceText = readText(path);
    if (!sourceText.includes("\u0000")) sources.set(file, sourceText);
  }
  const session = await options.connect(top);
  if (session === undefined) return refusal(symbol, { reason: "the TypeScript language server did not start" });
  try {
    const files = [...sources].map(([file, fileText]) => ({ path: join(top, file), text: fileText }));
    const server = await askServer(session, { files, path: symbolPath, positions });
    if (server === undefined) return refusal(symbol, { reason: "the TypeScript language server did not answer" });
    const lines = await callerLines(server, {
      top,
      realPath,
      texts: sources,
      symbolFile: symbol.file,
      spans: definitions.spans,
      positions,
    });
    if (!lines.ok) return refusal(symbol, { reason: UNSEEN });
    const kept = lines.files.filter((entry) => matchesAny(entry.file, { patterns: options.patterns }));
    const perFile = await Promise.all(
      kept.map((entry) => fileCallerUnits(entry.file, { text: sources.get(entry.file) ?? "", lines: entry.lines })),
    );
    return { ok: true, units: perFile.flat(), ...(warnings.length > 0 ? { warnings } : {}) };
  } finally {
    await session.close();
  }
}

interface RefusalOptions {
  reason: string;
}

function refusal(symbol: SymbolRef, options: RefusalOptions): CallerUnits {
  return { ok: false, message: `--symbol ${symbol.file}::${symbol.name}: could not resolve callers (${options.reason})` };
}

function listedNames(output: string): string[] {
  const names = new Set(output.split("\u0000"));
  names.delete("");
  return [...names].sort();
}

/** A TypeScript file whose name holds * or ?: scope globs cannot name it, so it is skipped with a warning. */
function isGlobSourceName(file: string): boolean {
  return TYPESCRIPT_FILE.test(file) && GLOB_CHARACTERS.test(file) && !ignored(file);
}

function isSourceName(file: string): boolean {
  const plain = TYPESCRIPT_FILE.test(file) && !GLOB_CHARACTERS.test(file);
  return plain && !ignored(file);
}

interface MatchesAnyOptions {
  patterns: RegExp[];
}

function matchesAny(file: string, options: MatchesAnyOptions): boolean {
  return options.patterns.length === 0 || options.patterns.some((pattern) => pattern.test(file));
}

interface UnsafeGitOptions {
  args: string[];
}

function unsafeGit(repo: string, options: UnsafeGitOptions): string {
  return git(repo, options.args);
}

function unsafeReadText(path: string): string {
  return readFileSync(path, "utf8");
}

function unsafeIsFile(path: string): boolean {
  return lstatSync(path, { throwIfNoEntry: false })?.isFile() === true;
}

function unsafeRealPath(path: string): string {
  return realpathSync.native(path);
}
