// A split's three outputs: a line per unit, JSON, and one markdown file per chunk to hand an agent.
import { type Chunk, fenceFor, lineRange, type Unit } from "./pack.ts";
import { chunkScope, type ScopeRule } from "../implement/scope.ts";
import { type Sides, sidesText } from "./conflict/sides.ts";
import { baseMarkdown } from "./conflict/base.ts";
import { callerScope } from "../callers/chunks.ts";
import { contextKey, contextText } from "../implement/context.ts";
import { conflictScope } from "./conflict/scope.ts";
import { MENTION_MARK } from "../callers/units.ts";
import { mergeScopes } from "../tree/merge.ts";
import type { Orchestrator, Tree } from "../tree/plan.ts";
import { type Member, renderBrief } from "../tree/brief.ts";
import { parse } from "yaml";

export type SplitMode = "review" | "conflict" | "implement" | "callers";

export interface SplitResult {
  mode: SplitMode;
  maxTokens: number;
  base?: string;
  /** callers: the `--symbol` value, `<file>::<name>`. */
  symbol?: string;
  /** conflict: which side of each block is which. */
  sides?: Sides;
  notes: Partial<Record<"high" | "mid" | "low", string>>;
  chunks: Chunk[];
  warnings: string[];
  /** `--path` globs that would find something, when the ones given match nothing; printed, not part of `--json`. */
  pathsToTry?: string[];
  pathMatchedNone?: true; // nothing to split only because --path left out what the mode found
  match?: true; // implement --match: only the matching entities are work
  /** implement --fanout: the chunks' agent names and the orchestrators above them. */
  tree?: Tree;
  repoFiles?: ReadonlySet<string>; // implement --match: the files that exist, for the test file rules; not part of `--json`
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

interface ScopeOfOptions {
  result: SplitResult;
}

/** What a chunk may change, for the modes that write a scope: implement, callers and conflict. */
export function scopeOf(chunk: Chunk, options: ScopeOfOptions): Record<string, ScopeRule> | undefined {
  const { result } = options;
  if (result.mode === "implement") return chunkScope(chunk, { chunks: result.chunks, ...(result.match ? { match: true } : {}), repoFiles: result.repoFiles });
  if (result.mode === "callers") return callerScope(chunk);
  if (result.mode === "conflict") return conflictScope(chunk, { chunks: result.chunks });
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
    if (rule === "any" || rule === "append") {
      lines.push(`${yamlScalar(file)}: ${rule}`);
      continue;
    }
    const patterns = Array.isArray(rule.add) ? rule.add.map(yamlScalar) : [];
    const listed = patterns.join(", ");
    const add = rule.add === true ? ", add: true" : rule.add ? `, add: [${listed}]` : "";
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
  for (const { agent, children, chunkIds } of result.tree?.orchestrators ?? []) {
    out.push(`orchestrator ${agent} leads ${children[0]} to ${children[children.length - 1]}, ${chunkIds.length} chunks`);
  }
  for (const warning of result.warnings) out.push(`WARN ${warning}`);
  const units = result.chunks.reduce((count, chunk) => count + chunk.units.length, 0);
  const over = result.chunks.filter((chunk) => chunk.tokens > result.maxTokens).length;
  const budget = over === 0 ? `at most ${result.maxTokens} per chunk` : `budget ${result.maxTokens} per chunk, ${over} over`;
  if (result.chunks.length === 0) {
    const reason = `${emptyReason(result)}${pathHint(result)}`;
    out.push(`result: nothing to split (${reason})`);
  } else {
    const chunkWord = result.chunks.length === 1 ? "chunk" : "chunks";
    const unitWord = units === 1 ? "unit" : "units";
    const tokens = totalTokens(result.chunks);
    out.push(`result: ${result.chunks.length} ${chunkWord}, ~${tokens} tokens in ${units} ${unitWord}, ${budget}`);
  }
  return `${out.join("\n")}\n`;
}

function pathHint(result: SplitResult): string {
  const { pathsToTry = [] } = result;
  if (pathsToTry.length === 0) return "";
  const quoted = pathsToTry.map((glob) => `'${glob}'`);
  const globs = quoted.join(", ");
  return `; globs match the whole path from the repository's top, try ${globs}`;
}

function emptyReason(result: SplitResult): string {
  const missed = result.pathMatchedNone === true;
  switch (result.mode) {
    case "review": return missed ? "--path matched none of the changes since the base" : "no changes since the base";
    case "conflict": return missed ? "--path matched none of the unmerged files" : "no unmerged files";
    case "implement": return implementEmptyReason(result);
    case "callers": return missed ? "--path matched none of the files that name the symbol" : "nothing names the symbol outside its definition";
    default: return isNever(result.mode);
  }
}

function isNever(value: never): never {
  throw new Error(`unexpected value: ${String(value)}`);
}

function implementEmptyReason(result: SplitResult): string {
  const missed = result.pathMatchedNone === true;
  if (result.match) return missed ? "--match matched no top-level entity in the files --path matched" : "--match matched no top-level entity";
  return missed ? "--path matched no non-empty text file" : "no files selected";
}

interface ChunkFileNameOptions {
  count: number;
  prefix: string;
  tree?: Tree;
}

/** Its agent name in the tree, when there is one; else `<prefix>-NN`: at least two digits, wider when the chunk count needs it. */
export function chunkFileName(chunk: Chunk, options: ChunkFileNameOptions): string {
  const agent = options.tree?.agents.get(chunk.id);
  if (agent !== undefined) return agent;
  const width = String(options.count).length;
  const number = String(chunk.id).padStart(Math.max(width, 2), "0");
  return `${options.prefix}-${number}`;
}

/** What an orchestrator may change: what the chunks below it may, merged. */
export function orchestratorScope(orchestrator: Orchestrator, options: ScopeOfOptions): Record<string, ScopeRule> {
  const below = options.result.chunks.filter((chunk) => orchestrator.chunkIds.includes(chunk.id));
  return mergeScopes(below.map((chunk) => scopeOf(chunk, options) ?? {}));
}

/** The entities of the chunks' units per file, each once. */
function workOf(chunks: Chunk[]): Member["work"] {
  const byFile = new Map<string, Set<string>>();
  for (const unit of chunks.flatMap((chunk) => chunk.units)) {
    const entities = byFile.get(unit.file) ?? new Set<string>();
    for (const name of unit.entities) entities.add(name);
    byFile.set(unit.file, entities);
  }
  return [...byFile].map(([file, entities]) => ({ file, entities: [...entities] }));
}

interface OrchestratorBriefOptions {
  result: SplitResult;
  tree: Tree;
}

/** The markdown file of one orchestrator. */
export function orchestratorBrief(orchestrator: Orchestrator, options: OrchestratorBriefOptions): string {
  const { result, tree } = options;
  const members = orchestrator.children.map((agent): Member => {
    const inner = tree.orchestrators.find((other) => other.agent === agent);
    const chunks = result.chunks.filter((chunk) => inner?.chunkIds.includes(chunk.id) ?? tree.agents.get(chunk.id) === agent);
    return { agent, tokens: totalTokens(chunks), work: workOf(chunks), ...(inner ? { leads: inner.chunkIds.length } : {}) };
  });
  return renderBrief(orchestrator, { members, scope: scopeYaml(orchestratorScope(orchestrator, { result })) });
}

export function renderJson(result: SplitResult, options: { files?: Map<number, string> }): string {
  const chunks = result.chunks.map((chunk) => {
    const scope = scopeOf(chunk, { result });
    return {
      id: chunk.id,
      ...(result.tree ? { agent: result.tree.agents.get(chunk.id) } : {}),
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
          ...(unit.context ? { context: unit.context.map((entry) => (entry.from ? `${entry.from}::${entry.name}` : entry.name)) } : {}),
          ...(unit.base ? { base: unit.base } : {}),
        };
      }),
    };
  });
  const report = { mode: result.mode, maxTokens: result.maxTokens, ...(result.base ? { base: result.base } : {}),
    ...(result.symbol ? { symbol: result.symbol } : {}),
    ...(result.sides ? { sides: result.sides } : {}),
    ...(result.tree ? { orchestrators: result.tree.orchestrators.map((lead) => ({ ...lead, scope: orchestratorScope(lead, { result }) })) } : {}),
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

/** Told to a chunk whose scope limits the names it may add. */
export const ADD_PATTERNS = "A new top-level name you add to a file must start as one of its add patterns does (total* allows totalOf), or be one of its exact add names (total allows only total).";

function hasAddPatterns(scope: Record<string, ScopeRule>): boolean {
  return Object.values(scope).some((rule) => typeof rule === "object" && Array.isArray(rule.add));
}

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
  if (result.sides) out.push("", sidesText(result.sides));
  // A conflict chunk's scope is for `check`: its agent edits inside the blocks, and the names `check` sees there can read oddly (`format#2`).
  const scope = result.mode === "conflict" ? undefined : scopeOf(chunk, { result });
  if (scope) out.push("", "Scope:", "", "```yaml", scopeYaml(scope).trimEnd(), "```");
  if (scope && hasAddPatterns(scope)) out.push("", ADD_PATTERNS);
  const language = result.mode === "review" ? "diff" : "";
  // Each context declaration shows once a chunk, and not at all when the chunk holds it as work or shows all its lines (overload signatures).
  const shown = new Set(chunk.units.flatMap((unit) => unit.entities.map((name) => `${unit.file}\0${name}`)));
  const workLines = new Set(chunk.units.flatMap((unit) => unit.rows.map((row) => `${unit.file}\0${row.line}`)));
  for (const unit of chunk.units) {
    for (const entry of unit.context ?? []) {
      const file = entry.from ?? unit.file;
      const allShown = entry.rows.every((row) => workLines.has(`${file}\0${row.line}`));
      if (allShown) shown.add(contextKey(unit, { entry }));
    }
  }
  for (const unit of chunk.units) {
    const names = unit.entities.length > 0 ? `: ${unit.entities.join(", ")}` : "";
    const part = unit.part ? ` (${partLabel(unit)})` : "";
    const text = unit.rows.map((row) => row.text).join("\n");
    const fence = fenceFor(text);
    out.push("", `## ${where(unit)}${names}${part}`, "", `${fence}${language}`, text, fence);
    const context = contextText(unit, { shown });
    if (context) out.push("", context);
    for (const entry of unit.context ?? []) shown.add(contextKey(unit, { entry }));
    if (unit.base) out.push("", baseMarkdown(unit.base));
  }
  return `${out.join("\n")}\n`;
}
