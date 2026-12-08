// `sarhad split`: cut a review, a merge's conflicts or an implementation into chunks that each fit a token budget.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { git } from "../git.ts";
import { globRe } from "../scopes.ts";
import { CHUNK_OVERHEAD, type Chunk, pack, type Unit } from "./pack.ts";
import { chunkFileName, chunkScope, INTRO, renderChunk, scopeYaml, renderJson, renderText, type SplitMode, type SplitResult, splitEntityWarnings } from "./render.ts";
import { conflictUnits, implementUnits, reviewUnits } from "./sources.ts";
import { EMPTY_POLICY, parseTierPolicy, TIERS, type TierPolicy } from "./tiers.ts";
import { estimateTokens } from "./tokens.ts";

export interface SplitCommand {
  mode: SplitMode;
  repo: string;
  maxTokens: number;
  json: boolean;
  base?: string;
  tiers?: string;
  paths: string[];
  out?: string;
}

/** Exit code and what to print; a usage problem is a message for stderr and exit 2. */
export type SplitOutcome = { exit: 0; stdout: string } | { exit: 2; stderr: string };

function compilePaths(globs: string[]): { ok: true; patterns: RegExp[] } | { ok: false; message: string } {
  const patterns: RegExp[] = [];
  for (const glob of globs) {
    const compiled = globRe({ glob, fileName: "--path" });
    if (!compiled.ok) return { ok: false, message: `--path "${glob}": ** must be a whole path segment (use * inside a name)` };
    patterns.push(compiled.re);
  }
  return { ok: true, patterns };
}

function loadPolicy(file: string | undefined): { ok: true; policy: TierPolicy } | { ok: false; message: string } {
  if (file === undefined) return { ok: true, policy: EMPTY_POLICY };
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch (error: unknown) {
    const reason = error instanceof Error ? error.message.split("\n")[0] : String(error);
    return { ok: false, message: `--tiers: ${reason}` };
  }
  return parseTierPolicy(text, { fileName: file });
}

/** The units' share of the budget: what is left after the chunk's title, instructions and longest tier note. */
function unitBudget(command: SplitCommand, options: { policy: TierPolicy }): number {
  const notes = TIERS.map((tier) => estimateTokens(options.policy[tier].note ?? ""));
  return command.maxTokens - CHUNK_OVERHEAD - estimateTokens(INTRO[command.mode]) - Math.max(...notes);
}

/** An implement unit also costs its line in the chunk's scope. */
function withScopeCost(units: Unit[]): Unit[] {
  return units.map((unit) => ({ ...unit, tokens: unit.tokens + estimateTokens(`${unit.file}: { edit: [${unit.entities.join(", ")}] }`) }));
}

async function unitsFor(command: SplitCommand, options: { repo: string; patterns: RegExp[]; policy: TierPolicy; base?: string }): Promise<Unit[]> {
  const { repo, patterns, policy, base } = options;
  switch (command.mode) {
    case "review": return reviewUnits(repo, { patterns, policy, base: base ?? "HEAD" });
    case "conflict": return conflictUnits(repo, { patterns });
    case "implement": return withScopeCost(await implementUnits(repo, { patterns }));
    default: return isNever(command.mode);
  }
}

function isNever(value: never): never {
  throw new Error(`unexpected split mode: ${String(value)}`);
}

/** The review base: where HEAD left `--base` (their merge base), so a branch is reviewed for what it added. */
function reviewBase(repo: string, base: string | undefined): string {
  if (base === undefined) return git(repo, ["rev-parse", "HEAD"]);
  return git(repo, ["merge-base", base, "HEAD"]);
}

/** Runs a split in `repo` (already checked to be a git work tree). */
export async function split(command: SplitCommand, options: { repo: string }): Promise<SplitOutcome> {
  const { repo } = options;
  const paths = compilePaths(command.paths);
  if (!paths.ok) return { exit: 2, stderr: paths.message };
  const loaded = loadPolicy(command.tiers);
  if (!loaded.ok) return { exit: 2, stderr: loaded.message };
  const { policy } = loaded;
  const budget = unitBudget(command, { policy });
  if (budget < 50) return { exit: 2, stderr: `--max-tokens ${command.maxTokens} leaves no room for code after the chunk's instructions; use at least ${command.maxTokens - budget + 50}` };
  const base = command.mode === "review" ? reviewBase(repo, command.base) : undefined;
  const units = await unitsFor(command, { repo, patterns: paths.patterns, policy, base });
  const chunks = pack(units, { budget });
  const notes = Object.fromEntries(TIERS.flatMap((tier) => (policy[tier].note ? [[tier, policy[tier].note]] : [])));
  const draft: SplitResult = { mode: command.mode, maxTokens: command.maxTokens, ...(base ? { base } : {}), notes, chunks, warnings: [] };
  const measured = chunks.map((chunk) => ({ ...chunk, tokens: estimateTokens(renderChunk(chunk, { result: draft })) }));
  const result: SplitResult = { ...draft, chunks: measured, warnings: warningsOf(measured, { maxTokens: command.maxTokens }) };
  const files = command.out === undefined ? undefined : writeChunks(result, { out: command.out });
  return { exit: 0, stdout: command.json ? renderJson(result, { files }) : renderText(result) + listFiles(files) };
}

function warningsOf(chunks: Chunk[], options: { maxTokens: number }): string[] {
  const over = chunks.filter((chunk) => chunk.tokens > options.maxTokens)
    .map((chunk) => `chunk ${chunk.id} is ~${chunk.tokens} tokens, over --max-tokens ${options.maxTokens}`);
  return [...over, ...splitEntityWarnings(chunks)];
}

/** Writes chunk-NN.md (and, for implement, chunk-NN.yaml, a .scopes file) per chunk; returns their paths by chunk id. */
function writeChunks(result: SplitResult, options: { out: string }): Map<number, string> {
  const directory = resolve(options.out);
  mkdirSync(directory, { recursive: true });
  const files = new Map<number, string>();
  for (const chunk of result.chunks) {
    const name = chunkFileName(chunk, { count: result.chunks.length });
    const path = join(directory, `${name}.md`);
    writeFileSync(path, renderChunk(chunk, { result }));
    if (result.mode === "implement") writeFileSync(join(directory, `${name}.yaml`), scopeYaml(chunkScope(chunk, { chunks: result.chunks })));
    files.set(chunk.id, path);
  }
  return files;
}

function listFiles(files: Map<number, string> | undefined): string {
  if (!files || files.size === 0) return "";
  return [...files.values()].map((path) => `wrote ${path}\n`).join("");
}
