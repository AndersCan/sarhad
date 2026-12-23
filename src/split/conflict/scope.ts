// What each conflict chunk's agent may change, as a .scopes file says it.
import { type Chunk, showsStatements, type Unit } from "../pack.ts";
import type { ScopeRule } from "../../implement/scope.ts";
import { TOP_LEVEL } from "../../scopes.ts";

export interface ConflictScopeOptions {
  /** Every chunk of the split, the given one included, in id order. */
  chunks: Chunk[];
}

interface FileOptions {
  file: string;
  chunks: Chunk[];
}

interface AnyHolderOptions {
  file: string;
}

/**
 * One conflict chunk's scope from its units' claims. A file claimed `any` is `any` only in the lowest-id chunk claiming
 * it so; names an earlier chunk claims are withheld; one chunk per file names `<top-level>`, when resolving its blocks
 * changes the file's statements; a file left with nothing gets `append` (`start` refuses an empty rule). A name holding `*` or `?` is left out: as a key it would be a glob claiming other files.
 */
export function conflictScope(chunk: Chunk, options: ConflictScopeOptions): Record<string, ScopeRule> {
  const scope: Record<string, ScopeRule> = {};
  for (const file of filesOf(chunk.units)) {
    const starred = /[*?]/.test(file);
    if (starred) continue;
    const holder = anyHolderId(options.chunks, { file });
    if (holder !== undefined) {
      if (holder === chunk.id) scope[file] = "any";
      continue;
    }
    scope[file] = editScopeOf(chunk, { file, chunks: options.chunks });
  }
  return scope;
}

/**
 * One warning line per file claimed `any` somewhere and spread over two or more chunks, naming the one chunk whose
 * scope may change it, and per file whose name holds `*` or `?` (no scope names it), in order of first appearance.
 */
export function conflictScopeWarnings(chunks: Chunk[]): string[] {
  const lines: string[] = [];
  for (const file of filesOf(chunks.flatMap((chunk) => chunk.units))) {
    const starred = /[*?]/.test(file);
    if (starred) {
      lines.push(`${file} holds * or ?, which a scope reads as a glob: no chunk's scope names it`);
      continue;
    }
    const holder = anyHolderId(chunks, { file });
    if (holder === undefined) continue;
    const ids = chunkIdsHolding(chunks, { file });
    if (ids.length < 2) continue;
    const idText = ids.join(", ");
    lines.push(`${file} is spread over chunks ${idText}; only chunk ${holder}'s scope may change it`);
  }
  return lines;
}

function claimsOf(unit: Unit): { edit: string[]; add: boolean } | "any" {
  return unit.claims ?? { edit: [], add: false };
}

function filesOf(units: Unit[]): string[] {
  const files = new Set<string>();
  for (const unit of units) files.add(unit.file);
  return [...files];
}

function anyHolderId(chunks: Chunk[], options: AnyHolderOptions): number | undefined {
  let holder: number | undefined;
  for (const other of chunks) {
    const claimsAny = other.units.some((unit) => unit.file === options.file && claimsOf(unit) === "any");
    if (!claimsAny) continue;
    const isLower = holder === undefined || other.id < holder;
    if (isLower) holder = other.id;
  }
  return holder;
}

interface ChunkIdsHoldingOptions {
  file: string;
}

function chunkIdsHolding(chunks: Chunk[], options: ChunkIdsHoldingOptions): number[] {
  const ids = new Set<number>();
  for (const chunk of chunks) {
    if (chunk.units.some((unit) => unit.file === options.file)) ids.add(chunk.id);
  }
  return [...ids].sort((first, second) => first - second);
}

/**
 * The one chunk that names the file's `<top-level>`: the one showing its conflicting statements, else, when only the
 * markers read as statements, the first with a block of the file. Undefined when no resolution changes a statement.
 */
function topLevelHolderId(options: FileOptions): number | undefined {
  const holding = options.chunks.map((chunk) => ({ id: chunk.id, units: chunk.units.filter((unit) => unit.file === options.file) }));
  const shows = holding.find(({ units }) => units.some(showsStatements));
  const holder = shows ?? holding.find(({ units }) => units.some((unit) => unit.editsTopLevel));
  return holder?.id;
}

function editScopeOf(chunk: Chunk, options: FileOptions): ScopeRule {
  const withheld = new Set<string>();
  for (const other of options.chunks) {
    if (other.id >= chunk.id) continue;
    for (const unit of other.units) {
      if (unit.file !== options.file) continue;
      const claims = claimsOf(unit);
      if (claims === "any") continue;
      for (const name of claims.edit) withheld.add(name);
    }
  }
  const names = new Set<string>();
  let add = false;
  for (const unit of chunk.units) {
    if (unit.file !== options.file) continue;
    const claims = claimsOf(unit);
    if (claims === "any") continue;
    if (claims.add) add = true;
    for (const name of claims.edit) {
      if (!withheld.has(name)) names.add(name);
    }
  }
  if (topLevelHolderId(options) === chunk.id) names.add(TOP_LEVEL);
  if (names.size === 0 && !add) return "append";
  const rule: { edit: string[]; add?: true } = { edit: [...names] };
  if (add) rule.add = true;
  return rule;
}
