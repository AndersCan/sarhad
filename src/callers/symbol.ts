// The symbol a callers split is about: `--symbol <file>::<name>` and where the file defines it.

import { extract } from "../entities.ts";

/** A top-level entity named by its file (a path from the repository's top) and its name. */
export interface SymbolRef {
  file: string;
  name: string;
}

export type ParsedSymbol = { ok: true; symbol: SymbolRef } | { ok: false; message: string };

const IDENTIFIER = /^[\p{ID_Start}_$][\p{ID_Continue}$\u200C\u200D]*$/u;

/**
 * Reads a `--symbol` value, split at the first `::`; the file is kept as written. A missing `::`, an empty file or a
 * name that is not one identifier (`/^[\p{ID_Start}_$][\p{ID_Continue}$\u200C\u200D]*$/u`, as TypeScript and Python
 * read one) is refused with `--symbol must be <file>::<name>, not "<raw>"`.
 */
export function parseSymbol(raw: string): ParsedSymbol {
  const separator = raw.indexOf("::");
  const file = separator === -1 ? "" : raw.slice(0, separator);
  const name = separator === -1 ? "" : raw.slice(separator + 2);
  if (file === "" || !IDENTIFIER.test(name)) {
    return { ok: false, message: `--symbol must be <file>::<name>, not "${raw}"` };
  }
  return { ok: true, symbol: { file, name } };
}

/** The lines of one definition, 1-based and inclusive. */
export interface Span {
  start: number;
  end: number;
}

export type Definitions = { ok: true; spans: Span[] } | { ok: false; message: string };

interface DefinitionsOptions {
  text: string;
}

/**
 * The spans of every top-level entity named `symbol.name` in `symbol.file` (`text` is its content), in `extract`'s
 * order: overloads and merged declarations each give one. Refused when the file has no grammar or defines no such
 * top-level name.
 */
export async function definitionsOf(symbol: SymbolRef, options: DefinitionsOptions): Promise<Definitions> {
  const entities = await extract(symbol.file, options.text);
  if (entities === null) {
    return { ok: false, message: `--symbol ${symbol.file}: sarhad does not parse this kind of file` };
  }
  const spans: Span[] = [];
  for (const entity of entities) {
    const isTopLevel = entity.parent === null && entity.path !== "<top-level>";
    const isNamed = entity.name === symbol.name;
    if (!isTopLevel || !isNamed) continue;
    spans.push({ start: entity.startLine, end: entity.endLine });
  }
  if (spans.length === 0) {
    return {
      ok: false,
      message: `--symbol ${symbol.file}::${symbol.name}: ${symbol.file} has no top-level ${symbol.name}`,
    };
  }
  return { ok: true, spans };
}
