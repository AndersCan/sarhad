// A split's three outputs: a line per unit, JSON, and one markdown file per chunk to hand an agent.
import { parse } from "yaml";
import { type Chunk, fenceFor, lineRange, type Unit } from "./pack.ts";

export type SplitMode = "review" | "conflict" | "implement";

export type ScopeRule = "any" | { edit: string[]; add?: true };

export interface SplitResult {
  mode: SplitMode;
  maxTokens: number;
  base?: string;
  notes: Partial<Record<"high" | "mid" | "low", string>>;
  chunks: Chunk[];
  warnings: string[];
  pathMatchedNone?: true; // nothing to split only because --path left out what the mode found
}

function where(unit: Unit): string {
  const range = lineRange(unit);
  if (!range) return unit.file;
  return range.start === range.end ? `${unit.file}:${range.start}` : `${unit.file}:${range.start}-${range.end}`;
}

function partLabel(unit: Unit): string {
  return unit.part ? `part ${unit.part.index}/${unit.part.count}` : "";
}

function totalTokens(chunks: Chunk[]): number {
  return chunks.reduce((total, chunk) => total + chunk.tokens, 0);
}

/**
 * What one implement chunk may change, as a .scopes file says it: `any` for a file the chunk holds whole. A file spread
 * over chunks gives each entity to the chunk with the first part that shows it (`edit`), and `add` to the chunk with
 * the file's first line; a file with no entities is `any` for that chunk alone.
 */
export function chunkScope(chunk: Chunk, options: { chunks: Chunk[] }): Record<string, ScopeRule> {
  const scope: Record<string, ScopeRule> = {};
  for (const file of new Set(chunk.units.map((unit) => unit.file))) {
    const held: { id: number; unit: Unit }[] = [];
    for (const other of options.chunks) {
      for (const unit of other.units) if (unit.file === file) held.push({ id: other.id, unit });
    }
    // A file's later run can fill an earlier chunk, so order its units by line, not by chunk.
    held.sort((left, right) => (lineRange(left.unit)?.start ?? 0) - (lineRange(right.unit)?.start ?? 0));
    if (held.every((entry) => entry.id === chunk.id)) {
      scope[file] = "any";
      continue;
    }
    const first = held[0].id === chunk.id;
    const names = new Set(held.flatMap((entry) => entry.unit.entities));
    if (names.size === 0) {
      if (first) scope[file] = "any";
      continue;
    }
    const edit = [...names].filter((name) => held.find((entry) => entry.unit.entities.includes(name))?.id === chunk.id);
    if (edit.length > 0 || first) scope[file] = first ? { edit, add: true } : { edit };
  }
  return scope;
}

/** Plain only when YAML reads it back as the same string: `null`, `true`, `~` or `1.5` plain would not be. */
function yamlScalar(text: string): string {
  return /^[\w./-]+$/.test(text) && !/^[-.]/.test(text) && parse(text) === text ? text : JSON.stringify(text);
}

/** A chunk's scope as a .scopes file: one line per file, edit lists inline. */
export function scopeYaml(scope: Record<string, ScopeRule>): string {
  const lines: string[] = [];
  for (const [file, rule] of Object.entries(scope)) {
    if (rule === "any") {
      lines.push(`${yamlScalar(file)}: any`);
      continue;
    }
    const add = rule.add ? ", add: true" : "";
    lines.push(`${yamlScalar(file)}: { edit: [${rule.edit.map(yamlScalar).join(", ")}]${add} }`);
  }
  return lines.length > 0 ? `${lines.join("\n")}\n` : "{}\n";
}

interface Holding {
  /** An entity's name in its file, or the whole unit a part was cut from when that unit names no entity. */
  key: string | Unit;
  what: string;
}

function holdingsOf(unit: Unit): Holding[] {
  if (unit.whole && unit.whole.entities.length === 0) return [{ key: unit.whole, what: `${where(unit.whole)} is larger than the budget and` }];
  return unit.entities.map((name) => ({ key: `${unit.file}\0${name}`, what: `${name} in ${unit.file} is` }));
}

/**
 * Each entity named by units in more than one chunk, with every chunk that shows it: no one chunk can own its whole
 * text. A part that names no entity is warned about by its lines.
 */
export function splitEntityWarnings(chunks: Chunk[]): string[] {
  const holders = new Map<string | Unit, { what: string; ids: Set<number> }>();
  for (const chunk of chunks) {
    for (const unit of chunk.units) {
      for (const { key, what } of holdingsOf(unit)) {
        const holder = holders.get(key) ?? { what, ids: new Set<number>() };
        holder.ids.add(chunk.id);
        holders.set(key, holder);
      }
    }
  }
  const warnings: string[] = [];
  for (const { what, ids } of holders.values()) {
    if (ids.size < 2) continue;
    const holding = [...ids].sort((left, right) => left - right).join(", ");
    warnings.push(`${what} spread over chunks ${holding}`);
  }
  return warnings;
}

export function renderText(result: SplitResult): string {
  const out: string[] = [];
  for (const chunk of result.chunks) {
    const tier = chunk.tier ? ` ${chunk.tier}` : "";
    out.push(`chunk ${chunk.id}${tier} ~${chunk.tokens} tokens`);
    for (const unit of chunk.units) {
      const details = [unit.entities.join(", "), `~${unit.tokens}`, partLabel(unit), unit.why ? `(${unit.why})` : ""].filter(Boolean).join("  ");
      out.push(`  ${where(unit)}  ${details}`);
    }
  }
  for (const warning of result.warnings) out.push(`WARN ${warning}`);
  const units = result.chunks.reduce((count, chunk) => count + chunk.units.length, 0);
  out.push(result.chunks.length === 0
    ? `result: nothing to split (${emptyReason(result)})`
    : `result: ${result.chunks.length} ${result.chunks.length === 1 ? "chunk" : "chunks"}, ~${totalTokens(result.chunks)} tokens in ${units} ${units === 1 ? "unit" : "units"}, at most ${result.maxTokens} per chunk`);
  return `${out.join("\n")}\n`;
}

function emptyReason(result: SplitResult): string {
  const missed = result.pathMatchedNone === true;
  switch (result.mode) {
    case "review": return missed ? "--path matched none of the changes since the base" : "no changes since the base";
    case "conflict": return missed ? "--path matched none of the unmerged files" : "no unmerged files";
    case "implement": return missed ? "--path matched no non-empty text file" : "no files selected";
    default: return isNever(result.mode);
  }
}

function isNever(value: never): never {
  throw new Error(`unexpected value: ${String(value)}`);
}

export function chunkFileName(chunk: Chunk, options: { count: number }): string {
  const width = String(options.count).length;
  return `chunk-${String(chunk.id).padStart(Math.max(width, 2), "0")}`;
}

export function renderJson(result: SplitResult, options: { files?: Map<number, string> }): string {
  const chunks = result.chunks.map((chunk) => ({
    id: chunk.id,
    ...(chunk.tier ? { tier: chunk.tier } : {}),
    ...(chunk.tier && result.notes[chunk.tier] ? { note: result.notes[chunk.tier] } : {}),
    tokens: chunk.tokens,
    ...(options.files?.has(chunk.id) ? { file: options.files.get(chunk.id) } : {}),
    ...(result.mode === "implement" ? { scope: chunkScope(chunk, { chunks: result.chunks }) } : {}),
    units: chunk.units.map((unit) => {
      const range = lineRange(unit);
      return {
        file: unit.file, lines: range ? [range.start, range.end] : undefined, entities: unit.entities, tokens: unit.tokens,
        ...(unit.tier ? { tier: unit.tier, why: unit.why } : {}),
        ...(unit.part ? { part: `${unit.part.index}/${unit.part.count}` } : {}),
      };
    }),
  }));
  const report = { mode: result.mode, maxTokens: result.maxTokens, ...(result.base ? { base: result.base } : {}),
    totalTokens: totalTokens(result.chunks), chunks, warnings: result.warnings };
  return `${JSON.stringify(report, undefined, 2)}\n`;
}

export const INTRO: Record<SplitMode, string> = {
  review: "Review these diff hunks. Lines start with + (added), - (removed) or a space (context).",
  conflict: "Resolve these merge conflicts in the working tree: keep what both sides meant, then remove every marker.",
  implement: "Change only what the scope below allows; the rest is context.",
};

/** The markdown file for one chunk: its instructions, then each unit under a heading naming file, lines and entities. */
export function renderChunk(chunk: Chunk, options: { result: SplitResult }): string {
  const { result } = options;
  const out: string[] = [];
  const tier = chunk.tier ? ` (${chunk.tier})` : "";
  out.push(`# Chunk ${chunk.id} of ${result.chunks.length}${tier}, ~${chunk.tokens} tokens`, "", INTRO[result.mode]);
  const note = chunk.tier ? result.notes[chunk.tier] : undefined;
  if (note) out.push("", note);
  if (result.mode === "implement") {
    const scope = scopeYaml(chunkScope(chunk, { chunks: result.chunks })).trimEnd();
    out.push("", "Scope:", "", "```yaml", scope, "```");
  }
  const language = result.mode === "review" ? "diff" : "";
  for (const unit of chunk.units) {
    const names = unit.entities.length > 0 ? `: ${unit.entities.join(", ")}` : "";
    const part = unit.part ? ` (${partLabel(unit)})` : "";
    const text = unit.rows.map((row) => row.text).join("\n");
    const fence = fenceFor(text);
    out.push("", `## ${where(unit)}${names}${part}`, "", `${fence}${language}`, text, fence);
  }
  return `${out.join("\n")}\n`;
}
