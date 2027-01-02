// `sarhad split`: cut a review, a merge's conflicts or an implementation into chunks that each fit a token budget.
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { CHUNK_OVERHEAD, type Chunk, pack, type Unit } from "./pack.ts";
import { ADD_PATTERNS, chunkFileName, INTRO, orchestratorBrief, orchestratorScope, renderChunk, renderJson, renderText, scopeOf, scopeYaml, splitEntityWarnings, type SplitMode, type SplitResult, symbolLine } from "./render.ts";
import { conflictUnits, implementUnits, reviewUnits } from "./sources.ts";
import { contextText } from "../implement/context.ts";
import { EMPTY_POLICY, parseTierPolicy, TIERS, type TierPolicy } from "./tiers.ts";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { callerUnits } from "../callers/find.ts";
import { config } from "../config.ts";
import { estimateTokens } from "./tokens.ts";
import { conflictState, git, gitFields } from "../git.ts";
import { candidatePatternsOf, type ScopeRule, testFileOf } from "../implement/scope.ts";
import { describeSides, type Sides, sidesText } from "./conflict/sides.ts";
import { conflictScopeWarnings } from "./conflict/scope.ts";
import { globRe } from "../scopes.ts";
import { MAX_LEVELS } from "../nest/names.ts";
import { packCallers } from "../callers/chunks.ts";
import { planTree } from "../tree/plan.ts";
import type { Session } from "../lsp/session.ts";
import { startServer } from "../lsp/server.ts";
import type { SymbolRef } from "../callers/symbol.ts";

export interface SplitCommand {
  mode: SplitMode;
  repo: string;
  maxTokens: number;
  json: boolean;
  base?: string;
  tiers?: string;
  paths: string[];
  out?: string;
  /** --out: the chunk file prefix; chunk when absent. */
  name?: string;
  /** callers: the entity whose call sites are split. */
  symbol?: SymbolRef;
  /** implement: only top-level entities whose text matches one of these are work. */
  match?: RegExp[];
  /** implement --out: the most agents one orchestrator leads; no orchestrators when absent. */
  fanout?: number;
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

/** Each `--path` glob at any depth, for those that do not start with `**` already: without its leading slash, which no path has, and with a leading `**\/`. */
function deeperGlobs(globs: string[]): string[] {
  const shallow = globs.filter((glob) => !glob.startsWith("**")).map((glob) => glob.replace(/^\//, ""));
  return shallow.map((glob) => (glob.startsWith("**") ? glob : `**/${glob}`));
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

/** `--symbol` as written: `<file>::<name>`. */
function symbolText(symbol: SymbolRef): string {
  return `${symbol.file}::${symbol.name}`;
}

/** The units' share of the budget: what is left after the chunk's title and instructions (callers: and its symbol line; conflict: its sides), before any tier note. */
interface UnitBudgetOptions {
  sides?: Sides;
}

function unitBudget(command: SplitCommand, options: UnitBudgetOptions): number {
  const symbol = command.symbol ? estimateTokens(`\n${symbolLine(symbolText(command.symbol))}`) : 0;
  // An implement chunk with add patterns says how to name new entities, after its scope.
  const addNote = command.mode === "implement" ? estimateTokens(`\n\n${ADD_PATTERNS}`) : 0;
  const sides = options.sides ? estimateTokens(`\n${sidesText(options.sides)}`) : 0;
  return command.maxTokens - CHUNK_OVERHEAD - estimateTokens(INTRO[command.mode]) - symbol - addNote - sides;
}

/** An implement or callers unit also costs its line in the chunk's scope, quotes included, and (implement) its context block. */
interface ScopeCostOptions {
  /** implement: the scope may name add patterns, one per entity. */
  patterns: boolean;
  /** implement --match: the scope may also name capitalised patterns and a test file. */
  match: boolean;
  /** The units' share of a chunk: a context over half of it is dropped, since every part of the unit would repeat it. */
  budget: number;
}

function withScopeCost(units: Unit[], options: ScopeCostOptions): Unit[] {
  return units.map((unit) => {
    const patterns = options.match ? unit.entities.flatMap(candidatePatternsOf) : unit.entities.map((name) => `${name}*`);
    const add = options.patterns && unit.entities.length > 0 ? { add: patterns } : {};
    const rules: Record<string, ScopeRule> = { [unit.file]: { edit: unit.entities, ...add } };
    // The longest name the test file can get, so the chunk stays in its budget whichever it gets.
    const test = options.match && unit.entities.length > 0 ? testFileOf(unit.file, { owner: unit.entities[0] }) : undefined;
    if (test !== undefined) rules[test] = "append";
    const scope = estimateTokens(scopeYaml(rules));
    const own = unit.context?.filter((entry) => entry.from === undefined) ?? [];
    // Other files' declarations go first when the context is too large, then the file's own.
    for (const context of [unit.context ?? [], own]) {
      if (context.length === 0) continue;
      const text = contextText({ ...unit, context }, { shown: new Set() });
      const cost = estimateTokens(`\n${text}\n`);
      if (cost <= options.budget / 2) return { ...unit, context, tokens: unit.tokens + scope + cost };
    }
    const bare: Unit = { ...unit, tokens: unit.tokens + scope };
    delete bare.context;
    return bare;
  });
}

/** A mode's units, or why it cannot find them (callers: a `--symbol` that names nothing). */
type Found = { ok: true; units: Unit[]; warnings?: string[] } | { ok: false; message: string };

interface UnitsForOptions {
  repo: string;
  patterns: RegExp[];
  policy: TierPolicy;
  base?: string;
  budget: number;
}

async function unitsFor(command: SplitCommand, options: UnitsForOptions): Promise<Found> {
  const { repo, patterns, policy, base, budget } = options;
  switch (command.mode) {
    case "review": return { ok: true, units: await reviewUnits(repo, { patterns, policy, base: base ?? "HEAD" }) };
    case "conflict": return { ok: true, units: await conflictUnits(repo, { patterns, budget }) };
    case "implement": {
      const found = await implementUnits(repo, { patterns, match: command.match });
      return { ok: true, units: withScopeCost(found.units, { patterns: true, match: command.match !== undefined, budget }), warnings: found.warnings };
    }
    case "callers": return callersFound(command, { repo, patterns });
    default: return isNever(command.mode);
  }
}

interface CallersFoundOptions {
  repo: string;
  patterns: RegExp[];
}

/** The project's tsc as a language server in the repository's top. */
function connectServer(top: string): Promise<Session | undefined> {
  return startServer(top, { tscPath: config.tscPath });
}

async function callersFound(command: SplitCommand, options: CallersFoundOptions): Promise<Found> {
  if (command.symbol === undefined) return { ok: false, message: "split callers needs --symbol <file>::<name>" };
  const found = await callerUnits(options.repo, { symbol: command.symbol, patterns: options.patterns, connect: connectServer });
  return found.ok ? { ok: true, units: withScopeCost(found.units, { patterns: false, match: false, budget: unitBudget(command, {}) }), ...(found.warnings ? { warnings: found.warnings } : {}) } : found;
}

function isNever(value: never): never {
  throw new Error(`unexpected split mode: ${String(value)}`);
}

interface ReviewBaseOptions {
  base?: string;
}

/** The review base: where HEAD left `--base` (their merge base), so a branch is reviewed for what it added. */
function reviewBase(repo: string, options: ReviewBaseOptions): { ok: true; sha: string } | { ok: false; message: string } {
  const { base } = options;
  if (base === undefined) return { ok: true, sha: git(repo, ["rev-parse", "HEAD"]) };
  try {
    return { ok: true, sha: git(repo, ["merge-base", base, "HEAD"]) };
  } catch (error: unknown) {
    // merge-base exits 1, saying nothing, when the two share no commit; a bad rev is git's own error.
    const noCommonCommit = error instanceof Error && "status" in error && error.status === 1;
    if (!noCommonCommit) throw error;
    return { ok: false, message: `--base ${base} shares no history with HEAD` };
  }
}

/** The files one prefix writes: `<prefix>-NN.md|yaml`, and `<prefix>-NN.NN.md|yaml` at any depth under an orchestrator. The prefix holds only letters, digits, `_`, `-` and `.`, so only `.` needs escaping. */
function chunkFileOf(prefix: string): RegExp {
  const escaped = prefix.replace(/\./g, "\\.");
  return new RegExp(`^${escaped}-\\d{2,}(\\.\\d{2,})*\\.(md|yaml)$`);
}

/** The files of any valid prefix: `<prefix>-NN.md|yaml`, a dotted prefix included. */
const ANY_CHUNK_FILE = /^[A-Za-z0-9_][A-Za-z0-9_-]*(\.[A-Za-z0-9_][A-Za-z0-9_-]*)*-\d{2,}(\.\d{2,})*\.(md|yaml)$/;

/** Whether a repo path is kept: not an untracked chunk file of any prefix in `--out`, when that is inside the repo, so a rerun does not split its own output. */
interface NotChunkOptions {
  out?: string;
  tracked: Set<string>;
}

function notChunkFileOf(repo: string, options: NotChunkOptions): (file: string) => boolean {
  const { out, tracked } = options;
  if (out === undefined || !existsSync(out)) return () => true;
  const top = realpathSync.native(git(repo, ["rev-parse", "--show-toplevel"]));
  const directory = relative(top, realpathSync.native(out));
  const outside = directory === ".." || directory.startsWith(`..${sep}`) || isAbsolute(directory);
  if (outside) return () => true;
  return (file) => {
    const chunkOfOut = ANY_CHUNK_FILE.test(basename(file)) && dirname(file) === (directory || ".");
    return !(chunkOfOut && !tracked.has(join(top, file)));
  };
}

/** Whether something exists at `path` and it is not a folder. */
function isFileAt(path: string): boolean {
  return existsSync(path) && !statSync(path).isDirectory();
}

/** The nearest of `path` and its parents that exists, if any. */
function nearestExisting(path: string): string | undefined {
  if (existsSync(path)) return path;
  const parent = dirname(path);
  return parent === path ? undefined : nearestExisting(parent);
}

/** Why `--out` cannot be written as a folder, in words; undefined when it can. */
function outProblemOf(out: string): string | undefined {
  const absolute = resolve(out);
  // existsSync is false for a path under a file, so the check starts from the nearest existing parent.
  const parent = nearestExisting(dirname(absolute));
  if (parent !== undefined && isFileAt(parent)) return `--out ${out}: a parent of it is a file; give a folder`;
  // existsSync follows links, so a link whose target is missing reads as absent; lstat sees the link itself, here or above `out`.
  for (let path = absolute; ; path = dirname(path)) {
    const link = lstatSync(path, { throwIfNoEntry: false });
    if (link?.isSymbolicLink() && !existsSync(path)) return path === absolute ? `--out ${out} is a link to nothing; give a folder` : `--out ${out}: ${path} is a link to nothing; give a folder`;
    if (dirname(path) === path) return undefined;
  }
}

/** Why a write failed because the folder refuses it, in words; undefined for any other failure. */
function unwritableReason(error: unknown): string | undefined {
  if (!(error instanceof Error) || !("code" in error)) return undefined;
  if (error.code === "EROFS") return "read-only file system";
  if (error.code === "EACCES" || error.code === "EPERM") return "permission denied";
  return undefined;
}

/** Runs a split in `repo` (already checked to be a git work tree). */
export async function split(command: SplitCommand, options: { repo: string }): Promise<SplitOutcome> {
  const { repo } = options;
  const paths = compilePaths(command.paths);
  if (!paths.ok) return { exit: 2, stderr: paths.message };
  const loaded = loadPolicy(command.tiers);
  if (!loaded.ok) return { exit: 2, stderr: loaded.message };
  const { policy } = loaded;
  const sides = command.mode === "conflict" ? describeSides(conflictState(repo)) : undefined;
  const budget = unitBudget(command, { sides });
  const noteTokens = Object.fromEntries(TIERS.map((tier) => [tier, estimateTokens(policy[tier].note ?? "")]));
  const tightest = budget - Math.max(...Object.values(noteTokens));
  const least = command.maxTokens - tightest + 50;
  if (tightest < 50) return { exit: 2, stderr: `--max-tokens ${command.maxTokens} leaves no room for code after the chunk's instructions; use at least ${least}` };
  if (command.out !== undefined && isFileAt(command.out)) return { exit: 2, stderr: `--out ${command.out} is a file; give a folder` };
  const outProblem = command.out === undefined ? undefined : outProblemOf(command.out);
  if (outProblem !== undefined) return { exit: 2, stderr: outProblem };
  const reviewed = command.mode === "review" ? reviewBase(repo, { base: command.base }) : undefined;
  if (reviewed && !reviewed.ok) return { exit: 2, stderr: reviewed.message };
  const base = reviewed?.sha;
  const tracked = command.out === undefined ? new Set<string>() : trackedFilesOf(repo);
  const outTracked = command.out === undefined ? new Set<string>() : trackedFilesAt(command.out);
  const prefix = command.name ?? "chunk";
  const kept = notChunkFileOf(repo, { out: command.out, tracked });
  async function found(patterns: RegExp[]): Promise<Found> {
    const all = await unitsFor(command, { repo, patterns, policy, base, budget });
    return all.ok ? { ok: true, units: all.units.filter((unit) => kept(unit.file)), warnings: all.warnings } : all;
  }
  const selected = await found(paths.patterns);
  if (!selected.ok) return { exit: 2, stderr: selected.message };
  const { units, warnings: foundWarnings = [] } = selected;
  async function foundWithoutPaths(): Promise<boolean> {
    const all = await found([]);
    return all.ok && all.units.length > 0;
  }
  // implement with --path reads every file, so finding nothing means --path matched no file it could split.
  const pathMatchedNone = units.length === 0 && paths.patterns.length > 0 && (command.mode === "implement" || (await foundWithoutPaths()));
  /** The globs that find something once they match at any depth, so the hint to try them is true. */
  async function globsToTry(): Promise<string[]> {
    const globs = deeperGlobs(command.paths);
    const deeper = compilePaths(globs);
    if (globs.length === 0 || !deeper.ok) return [];
    const matching = await found(deeper.patterns);
    if (!matching.ok) return [];
    return globs.filter((_, index) => matching.units.some((unit) => deeper.patterns[index].test(unit.file)));
  }
  const pathsToTry = pathMatchedNone ? await globsToTry() : [];
  const chunks = command.mode === "callers" ? packCallers(units, { budget }) : pack(units, { budget, notes: noteTokens });
  const notes = Object.fromEntries(TIERS.flatMap((tier) => (policy[tier].note ? [[tier, policy[tier].note]] : [])));
  const draft: SplitResult = { mode: command.mode, maxTokens: command.maxTokens, ...(base ? { base } : {}), notes, chunks, warnings: [] };
  if (command.symbol) draft.symbol = symbolText(command.symbol);
  if (command.match) {
    draft.match = true;
    draft.repoFiles = new Set(gitFields(repo, { args: ["ls-files", "-z", "--full-name", "--cached", "--others", "--exclude-standard", "--", ":/"], input: "" }));
  }
  if (sides) draft.sides = sides;
  if (command.fanout !== undefined) {
    draft.tree = planTree(chunks.map((chunk) => chunk.id), { fanout: command.fanout, prefix });
    const deepest = Math.max(0, ...[...draft.tree.agents.values()].map((agent) => agent.split(".").length));
    if (deepest > MAX_LEVELS) return { exit: 2, stderr: `--fanout ${command.fanout} nests ${chunks.length} chunks ${deepest} levels deep, over ${MAX_LEVELS}; give a larger --fanout or --max-tokens` };
  }
  if (pathMatchedNone) draft.pathMatchedNone = pathMatchedNone;
  if (pathsToTry.length > 0) draft.pathsToTry = pathsToTry;
  const measured = chunks.map((chunk) => measure(chunk, { result: draft }));
  const scopeWarnings = command.mode === "conflict" ? conflictScopeWarnings(measured) : [];
  const result: SplitResult = { ...draft, chunks: measured, warnings: [...foundWarnings, ...warningsOf(measured, { maxTokens: command.maxTokens }), ...scopeWarnings] };
  if (command.out !== undefined) {
    const clash = trackedWriteOf(result, { tracked: outTracked, out: command.out, prefix });
    if (clash) return { exit: 2, stderr: `--out ${command.out}: ${clash} is tracked by git; choose a folder without tracked chunk files` };
  }
  let written: Written | undefined;
  if (command.out !== undefined) {
    try {
      written = writeChunks(result, { tracked: outTracked, out: command.out, prefix });
    } catch (error: unknown) {
      const reason = unwritableReason(error);
      if (reason === undefined) throw error;
      return { exit: 2, stderr: `--out ${command.out}: cannot write there (${reason})` };
    }
  }
  return { exit: 0, stdout: command.json ? renderJson(result, { files: written?.files }) : renderText(result) + listFiles(written) };
}

/** A chunk with the tokens of its file as written, title included: the count it states can change the count. */
function measure(chunk: Chunk, options: { result: SplitResult }): Chunk {
  let tokens = chunk.tokens;
  // A larger count costs as much or more to write, so the steps all run one way and settle within one or two.
  for (;;) {
    const written = estimateTokens(renderChunk({ ...chunk, tokens }, options));
    if (written === tokens) return { ...chunk, tokens };
    tokens = written;
  }
}

function warningsOf(chunks: Chunk[], options: { maxTokens: number }): string[] {
  const over = chunks.filter((chunk) => chunk.tokens > options.maxTokens)
    .map((chunk) => `chunk ${chunk.id} is ~${chunk.tokens} tokens, over --max-tokens ${options.maxTokens}`);
  return [...over, ...splitEntityWarnings(chunks)];
}

/** Absolute paths of every file the repo tracks, whatever the directory `repo` is in. */
function trackedFilesOf(repo: string): Set<string> {
  const top = realpathSync.native(git(repo, ["rev-parse", "--show-toplevel"]));
  // -z keeps names unquoted: git would otherwise print a non-ASCII name in escaped, quoted form.
  const files = git(repo, ["ls-files", "-z", "--full-name", "--", ":/"]).split("\0").filter((file) => file !== "");
  return new Set(files.map((file) => join(top, file)));
}

/** The tracked files of the repository that holds `path`, or of the nearest existing ancestor's repository; none when that is in no repository. */
function trackedFilesAt(path: string): Set<string> {
  if (!existsSync(path)) return trackedFilesAt(dirname(path));
  try {
    return trackedFilesOf(path);
  } catch {
    // git exits non-zero outside any repository; nothing there is tracked.
    return new Set<string>();
  }
}

/** The real path of a path that may not exist yet: its nearest existing ancestor's real path, then the rest as named. */
function realpathOf(path: string): string {
  if (existsSync(path)) return realpathSync.native(path);
  return join(realpathOf(dirname(path)), basename(path));
}

/** The first file a run would write in `--out` that git tracks, by name; a run that finds one writes nothing. */
interface TrackedWriteOptions {
  tracked: Set<string>;
  out: string;
  prefix: string;
}

function trackedWriteOf(result: SplitResult, options: TrackedWriteOptions): string | undefined {
  const directory = realpathOf(resolve(options.out));
  for (const { agent } of result.tree?.orchestrators ?? []) {
    const clash = [`${agent}.md`, `${agent}.yaml`].find((file) => options.tracked.has(join(directory, file)));
    if (clash) return clash;
  }
  for (const chunk of result.chunks) {
    const name = chunkFileName(chunk, { count: result.chunks.length, prefix: options.prefix, tree: result.tree });
    const written = scopeOf(chunk, { result }) ? [`${name}.md`, `${name}.yaml`] : [`${name}.md`];
    const clash = written.find((file) => options.tracked.has(join(directory, file)));
    if (clash) return clash;
  }
  return undefined;
}

interface WriteOptions {
  tracked: Set<string>;
  out: string;
  prefix: string;
  write?: (path: string, options: WriteTextOptions) => void;
}

interface WriteTextOptions {
  text: string;
}

function unsafeWriteText(path: string, options: WriteTextOptions): void {
  writeFileSync(path, options.text);
}

interface Written {
  /** The orchestrators' briefs, in tree order. */
  briefs: string[];
  /** The chunks' files, by chunk id. */
  files: Map<number, string>;
}

/** Removes the chunk files of this run's prefix a run before left, then writes `<prefix>-NN.md` (and, for implement and callers, `<prefix>-NN.yaml`, a .scopes file) per chunk, and the same pair per orchestrator; returns the .md paths. */
function writeChunks(result: SplitResult, options: WriteOptions): Written {
  mkdirSync(resolve(options.out), { recursive: true });
  const directory = realpathSync.native(resolve(options.out));
  const { tracked, prefix, write = unsafeWriteText } = options;
  const ownFile = chunkFileOf(prefix);
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    // A link is removed as itself: rmSync does not follow it, so its target is left alone.
    const isChunkFile = (entry.isFile() || entry.isSymbolicLink()) && ownFile.test(entry.name);
    // A chunk file under version control is the repo's own file, not a leftover of a run.
    const isLeftover = isChunkFile && !tracked.has(path);
    if (isLeftover) rmSync(path);
  }
  const { tree } = result;
  const briefs: string[] = [];
  if (tree) {
    for (const orchestrator of tree.orchestrators) {
      const brief = join(directory, `${orchestrator.agent}.md`);
      write(brief, { text: orchestratorBrief(orchestrator, { result, tree }) });
      write(join(directory, `${orchestrator.agent}.yaml`), { text: scopeYaml(orchestratorScope(orchestrator, { result })) });
      briefs.push(brief);
    }
  }
  const files = new Map<number, string>();
  for (const chunk of result.chunks) {
    const name = chunkFileName(chunk, { count: result.chunks.length, prefix, tree });
    const path = join(directory, `${name}.md`);
    write(path, { text: renderChunk(chunk, { result }) });
    const scope = scopeOf(chunk, { result });
    if (scope) write(join(directory, `${name}.yaml`), { text: scopeYaml(scope) });
    files.set(chunk.id, path);
  }
  return { briefs, files };
}

function listFiles(written: Written | undefined): string {
  if (!written) return "";
  const lines = [...written.briefs, ...written.files.values()].map((path) => `wrote ${path}\n`);
  return lines.join("");
}
