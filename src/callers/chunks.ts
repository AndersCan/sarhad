// Packs call-site units into chunks in the order given, and says what each chunk may change.
import type { Chunk, Unit } from "../split/pack.ts";
import { MENTION_MARK } from "./units.ts";

interface PackCallersOptions {
  budget: number;
}

/**
 * Packs units into chunks in order, keeping units whole. A unit joins the last chunk while the total stays within
 * `budget`; a unit over the budget gets a chunk of its own. Chunks are numbered from 1 and carry no tier.
 * Import-only units go in after the others, into a chunk of their file, else the first that fits, else the lightest.
 */
export function packCallers(units: Unit[], options: PackCallersOptions): Chunk[] {
  const sites = units.filter((one) => !isImportOnly(one));
  const imports = units.filter((one) => isImportOnly(one));
  const chunks: Chunk[] = [];
  for (const one of sites.length > 0 ? sites : units) {
    const last = chunks.at(-1);
    if (last && last.tokens + one.tokens <= options.budget) {
      last.units.push(one);
      last.tokens += one.tokens;
    } else {
      chunks.push({ id: chunks.length + 1, tokens: one.tokens, units: [one] });
    }
  }
  if (sites.length > 0) {
    for (const one of imports) placeImport(chunks, { one, budget: options.budget });
    for (const chunk of chunks) chunk.units.sort((a, b) => units.indexOf(a) - units.indexOf(b));
  }
  return chunks;
}

/** A unit whose marked lines all lie inside import or re-export statements, including ones spanning several rows. */
function isImportOnly(one: Unit): boolean {
  let inStatement = false;
  let marked = 0;
  for (const row of one.rows) {
    const isMarked = row.text.startsWith(MENTION_MARK);
    const line = (isMarked ? row.text.slice(MENTION_MARK.length) : row.text).trim();
    const wasInStatement: boolean = inStatement;
    const isImport = wasInStatement || isImportLine(line) || OPENS_STATEMENT.test(line);
    if (isMarked) {
      marked += 1;
      if (!isImport) return false;
    }
    inStatement = wasInStatement ? !CLOSES_STATEMENT.test(line) : OPENS_STATEMENT.test(line);
  }
  return marked > 0;
}

/** An import or re-export whose braces are not closed on its row, such as `import {`. */
const OPENS_STATEMENT = /^(?:import(?:\s+type)?(?:\s+\w+\s*,)?|export(?:\s+type)?)\s*\{[^}]*$/;
/** The row that ends a multi-row statement: its `from "<path>"`, or a `;`. */
const CLOSES_STATEMENT = /\bfrom\s*["']|;/;

function isImportLine(line: string): boolean {
  if (line.startsWith("import ")) return true;
  return (line.startsWith("export {") || line.startsWith("export type {") || line.startsWith("export *")) && line.includes(" from ");
}

interface PlaceImportOptions {
  one: Unit;
  budget: number;
}

function placeImport(chunks: Chunk[], options: PlaceImportOptions): void {
  const { one, budget } = options;
  const sameFile = chunks.find((chunk) => chunk.units.some((other) => other.file === one.file));
  const fits = chunks.find((chunk) => chunk.tokens + one.tokens <= budget);
  const lightest = chunks.reduce((least, chunk) => (chunk.tokens < least.tokens ? chunk : least));
  const target = sameFile ?? fits ?? lightest;
  target.units.push(one);
  target.tokens += one.tokens;
}

/**
 * The `.scopes` edit list for one chunk: each file its units name, with the entity names it may change. A name is
 * the text before its first `::`; `<top-level>` is left out, so a file may map to an empty list. Only `edit` is
 * written, never `any` or `add`, so no new entity is allowed.
 */
export function callerScope(chunk: Chunk): Record<string, { edit: string[] }> {
  const scope: Record<string, { edit: string[] }> = {};
  for (const one of chunk.units) {
    if (!Object.hasOwn(scope, one.file)) scope[one.file] = { edit: [] };
    const edit = scope[one.file].edit;
    for (const entity of one.entities) {
      const name = checkName(entity);
      if (name !== "<top-level>" && !edit.includes(name)) edit.push(name);
    }
  }
  return scope;
}

function checkName(entity: string): string {
  const cut = entity.indexOf("::");
  return cut === -1 ? entity : entity.slice(0, cut);
}
