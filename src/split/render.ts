// A split's three outputs: a line per unit, JSON, and one markdown file per chunk to hand an agent.
import { type Chunk, fenceFor, lineRange, type Unit } from "./pack.ts";
import { callerScope } from "../callers/chunks.ts";
import { MENTION_MARK } from "../callers/units.ts";
import { parse } from "yaml";

export type SplitMode = "review" | "conflict" | "implement" | "callers";

export type ScopeRule = "any" | { edit: string[]; add?: true };

export interface SplitResult {
  mode: SplitMode;
  maxTokens: number;
  base?: string;
  /** callers: the `--symbol` value, `<file>::<name>`. */
  symbol?: string;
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
  const index = scopeIndexOf(options.chunks);
  const scope: Record<string, ScopeRule> = {};
  for (const file of new Set(chunk.units.map((unit) => unit.file))) {
    // A name holding * or ? would read back as a glob that claims other files, so it may not hold a whole-file `any`.
    const starred = /[*?]/.test(file);
    const entry = index.get(file);
    const onlyThisChunk = entry !== undefined && entry.owners.size === 1 && entry.owners.has(chunk.id);
    if (!entry || onlyThisChunk) {
      if (!starred) scope[file] = "any";
      continue;
    }
    const first = entry.first === chunk.id;
    if (!entry.named) {
      if (first && !starred) scope[file] = "any";
      continue;
    }
    const edit = [...(entry.edits.get(chunk.id) ?? [])];
    if (edit.length > 0 || first) scope[file] = first ? { edit, add: true } : { edit };
  }
  // A rename's old path has no unit of its own: its chunk is the one holding the new path's first part, so one scope covers it.
  const from = chunk.units.find((unit) => unit.renamedFrom && index.get(unit.file)?.first === chunk.id)?.renamedFrom;
  if (from) scope[from] = "any";
  return scope;
}

interface FileScope {
  /** Ids of the chunks holding any unit of the file. */
  owners: Set<number>;
  /** Id of the chunk holding the file's first unit by line. */
  first: number;
  /** Whether any unit of the file names an entity. */
  named: boolean;
  /** Chunk id to the entities it is the first chunk to show, in the order the file names them. */
  edits: Map<number, string[]>;
}

// chunkScope is asked once per chunk with the same array, so index each array's files once.
const scopeIndexes = new WeakMap<Chunk[], Map<string, FileScope>>();

function scopeIndexOf(chunks: Chunk[]): Map<string, FileScope> {
  const cached = scopeIndexes.get(chunks);
  if (cached) return cached;
  const heldByFile = new Map<string, { id: number; unit: Unit }[]>();
  for (const other of chunks) {
    for (const unit of other.units) {
      const held = heldByFile.get(unit.file) ?? [];
      held.push({ id: other.id, unit });
      heldByFile.set(unit.file, held);
    }
  }
  const index = new Map<string, FileScope>();
  for (const [file, held] of heldByFile) {
    // A file's later run can fill an earlier chunk, so order its units by line, not by chunk.
    held.sort((left, right) => (lineRange(left.unit)?.start ?? 0) - (lineRange(right.unit)?.start ?? 0));
    const owner = new Map<string, number>();
    for (const entry of held) {
      for (const name of entry.unit.entities) if (!owner.has(name)) owner.set(name, entry.id);
    }
    const edits = new Map<number, string[]>();
    for (const [name, id] of owner) {
      const names = edits.get(id) ?? [];
      names.push(name);
      edits.set(id, names);
    }
    index.set(file, { owners: new Set(held.map((entry) => entry.id)), first: held[0].id, named: owner.size > 0, edits });
  }
  scopeIndexes.set(chunks, index);
  return index;
}

interface ScopeOfOptions {
  result: SplitResult;
}

/** What a chunk may change, for the modes that write a scope: implement and callers. */
export function scopeOf(chunk: Chunk, options: ScopeOfOptions): Record<string, ScopeRule> | undefined {
  const { result } = options;
  if (result.mode === "implement") return chunkScope(chunk, { chunks: result.chunks });
  if (result.mode === "callers") return callerScope(chunk);
  return undefined;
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
  const over = result.chunks.filter((chunk) => chunk.tokens > result.maxTokens).length;
  const budget = over === 0 ? `at most ${result.maxTokens} per chunk` : `budget ${result.maxTokens} per chunk, ${over} over`;
  if (result.chunks.length === 0) {
    const reason = emptyReason(result);
    out.push(`result: nothing to split (${reason})`);
  } else {
    const chunkWord = result.chunks.length === 1 ? "chunk" : "chunks";
    const unitWord = units === 1 ? "unit" : "units";
    const tokens = totalTokens(result.chunks);
    out.push(`result: ${result.chunks.length} ${chunkWord}, ~${tokens} tokens in ${units} ${unitWord}, ${budget}`);
  }
  return `${out.join("\n")}\n`;
}

function emptyReason(result: SplitResult): string {
  const missed = result.pathMatchedNone === true;
  switch (result.mode) {
    case "review": return missed ? "--path matched none of the changes since the base" : "no changes since the base";
    case "conflict": return missed ? "--path matched none of the unmerged files" : "no unmerged files";
    case "implement": return missed ? "--path matched no non-empty text file" : "no files selected";
    case "callers": return missed ? "--path matched none of the files that name the symbol" : "nothing names the symbol outside its definition";
    default: return isNever(result.mode);
  }
}

function isNever(value: never): never {
  throw new Error(`unexpected value: ${String(value)}`);
}

interface ChunkFileNameOptions {
  count: number;
  prefix: string;
}

/** `<prefix>-NN`: at least two digits, wider when the chunk count needs it. */
export function chunkFileName(chunk: Chunk, options: ChunkFileNameOptions): string {
  const width = String(options.count).length;
  const number = String(chunk.id).padStart(Math.max(width, 2), "0");
  return `${options.prefix}-${number}`;
}

export function renderJson(result: SplitResult, options: { files?: Map<number, string> }): string {
  const chunks = result.chunks.map((chunk) => {
    const scope = scopeOf(chunk, { result });
    return {
      id: chunk.id,
      ...(chunk.tier ? { tier: chunk.tier } : {}),
      ...(chunk.tier && result.notes[chunk.tier] ? { note: result.notes[chunk.tier] } : {}),
      tokens: chunk.tokens,
      ...(options.files?.has(chunk.id) ? { file: options.files.get(chunk.id) } : {}),
      ...(scope ? { scope } : {}),
      units: chunk.units.map((unit) => {
        const range = lineRange(unit);
        return {
          file: unit.file, lines: range ? [range.start, range.end] : undefined, entities: unit.entities, tokens: unit.tokens,
          ...(unit.tier ? { tier: unit.tier, why: unit.why } : {}),
          ...(unit.part ? { part: `${unit.part.index}/${unit.part.count}` } : {}),
        };
      }),
    };
  });
  const report = { mode: result.mode, maxTokens: result.maxTokens, ...(result.base ? { base: result.base } : {}),
    ...(result.symbol ? { symbol: result.symbol } : {}),
    totalTokens: totalTokens(result.chunks), chunks, warnings: result.warnings,
    ...(result.pathMatchedNone ? { pathMatchedNone: true } : {}) };
  return `${JSON.stringify(report, undefined, 2)}\n`;
}

export const INTRO: Record<SplitMode, string> = {
  review: "Review these diff hunks. Lines start with + (added), - (removed) or a space (context).",
  conflict: "Resolve these merge conflicts in the working tree: keep what both sides meant, then remove every marker.",
  implement: "Change only what the scope below allows; the rest is context.",
  callers: `Update these call sites of the symbol below. A line starting with "${MENTION_MARK.trim()}" names it; the first two characters of each line are not in the file. Change only what the scope below allows; the rest is context.`,
};

/** The line a callers chunk names its symbol on. */
export function symbolLine(symbol: string): string {
  return `Symbol: ${symbol}`;
}

/** The markdown file for one chunk: its instructions, then each unit under a heading naming file, lines and entities. */
export function renderChunk(chunk: Chunk, options: { result: SplitResult }): string {
  const { result } = options;
  const out: string[] = [];
  const tier = chunk.tier ? ` (${chunk.tier})` : "";
  out.push(`# Chunk ${chunk.id} of ${result.chunks.length}${tier}, ~${chunk.tokens} tokens`, "", INTRO[result.mode]);
  const note = chunk.tier ? result.notes[chunk.tier] : undefined;
  if (note) out.push("", note);
  if (result.symbol) out.push("", symbolLine(result.symbol));
  const scope = scopeOf(chunk, { result });
  if (scope) out.push("", "Scope:", "", "```yaml", scopeYaml(scope).trimEnd(), "```");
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
