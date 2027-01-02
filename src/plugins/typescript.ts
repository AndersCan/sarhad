// TypeScript 7 (native). One tsc run per checkout gives both the errors and the .d.ts API:
// declaration emit type-checks the whole program.
import { type ChildProcessWithoutNullStreams, spawn, spawnSync, type SpawnSyncReturns } from "node:child_process";
import { existsSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { dirname, extname, join, posix, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "../config.ts";
import { extract } from "../entities.ts";
import { gitFields } from "../git.ts";
import type { Channel } from "../lsp/session.ts";
import type { ChildInput, ChildResult, EntryJob } from "./compiler-child.ts";
import { entriesOf, type PackageEntry, sourceOf } from "./entries.ts";
import { parsePackageJson } from "./parse-package-json.ts";
import type { ApiEntry, Diag, EntryExports, Plugin, SkippedEntry } from "./types.ts";

function walk(d: string, out: string[] = []) {
  if (existsSync(d)) for (const e of readdirSync(d, { withFileTypes: true })) {
    const p = join(d, e.name);
    if (e.isDirectory()) walk(p, out); else out.push(p);
  }
  return out;
}

interface DtsFile {
  file: string; // its path: the grammar is chosen by extension
  text: string;
}

/**
 * Public declarations of one emitted .d.ts. tree-sitter-typescript cannot parse an inline import type with type
 * arguments (`import("./x").T<A>`), and its error recovery cuts the declaration short; parse with each
 * `import("…")` swapped for an identifier, then put the import back in the text.
 */
export async function dtsApi(options: DtsFile): Promise<{ path: string; decl: string }[]> {
  const imports: string[] = [];
  function placeholder(found: string): string {
    const index = imports.push(found) - 1;
    return `__import${index}__`;
  }
  const parseable = options.text.replace(/import\("[^"\n]*"\)/g, placeholder);
  const api: { path: string; decl: string }[] = [];
  for (const entity of (await extract(options.file, parseable)) ?? []) {
    if (entity.parent || !entity.exported) continue;
    const decl = entity.text.replace(/__import(\d+)__/g, (_, index: string) => imports[Number(index)]);
    api.push({ path: entity.path, decl: decl.replace(/\bdeclare\s+/g, "").replace(/\s+/g, " ").trim() });
  }
  return api;
}

function isEmptyList(field: unknown): boolean {
  return Array.isArray(field) && field.length === 0;
}

/** tsconfig.json text without comments, byte order marks or trailing commas; string contents are left alone. */
function stripJsonc(text: string): string {
  const withoutComments = text.replace(/"(?:\\.|[^"\\])*"|\/\/[^\n]*|\/\*[\s\S]*?\*\/|\uFEFF/g, (token) => (token.startsWith('"') ? token : ""));
  return withoutComments.replace(/"(?:\\.|[^"\\])*"|,(?=\s*[}\]])/g, (token) => (token.startsWith('"') ? token : ""));
}

/**
 * The reference paths of a solution-style tsconfig: a non-empty `references` with no source of its own (`files: []` and
 * no `include`, or an empty one). Undefined for any other tsconfig, or one that does not parse.
 */
export function solutionReferences(text: string): string[] | undefined {
  let parsed: { files?: unknown; include?: unknown; references?: unknown };
  try {
    parsed = JSON.parse(stripJsonc(text));
  } catch {
    return undefined;
  }
  if (!parsed) return undefined;
  const references = Array.isArray(parsed.references) ? parsed.references : [];
  const paths = references.flatMap((reference) => (typeof reference?.path === "string" ? [reference.path] : []));
  // With neither field tsc includes every source under the folder, so only an explicit empty list owns no files.
  const ownsNoFiles = isEmptyList(parsed.files) && (parsed.include === undefined || isEmptyList(parsed.include));
  return paths.length > 0 && ownsNoFiles ? paths : undefined;
}

function unsafeReadText(file: string): string {
  return readFileSync(file, "utf8");
}

interface SolutionWarningOptions {
  dir: string;
  read?: (file: string) => string;
}

/** The WARN line for a root tsconfig.json that is solution-style, or undefined. */
export function solutionWarning(options: SolutionWarningOptions): string | undefined {
  const { dir, read = unsafeReadText } = options;
  const references = solutionReferences(read(join(dir, "tsconfig.json")));
  if (!references) return undefined;
  const listed = references.join(", ");
  return `WARN tsconfig.json is solution-style; the referenced projects were not type-checked: ${listed}`;
}

interface ParseDiagsOptions {
  dir: string;
  stdout: string;
}

/** The errors tsc printed on stdout, one per line: `file(line,col): error TSn: msg`, or `error TSn: msg` for config. */
function parseDiags(options: ParseDiagsOptions): Diag[] {
  const { dir, stdout } = options;
  const diags: Diag[] = [];
  for (const text of stdout.split("\n")) {
    const match = text.match(/^(.+?)\((\d+),\d+\): error (TS\d+): (.*)$/);
    if (match) diags.push({ file: relative(dir, resolve(dir, match[1])), line: +match[2], code: match[3], msg: match[4] });
    else if (/^error TS\d+/.test(text)) diags.push({ file: "<config>", line: 0, code: text.split(":")[0].slice(6), msg: text });
  }
  return diags;
}

interface TscOptions {
  dir: string;
  out: string;
  extra: string[]; // flags added to the declaration-emit run
}

/** One declaration-emit run of the project's tsc; its stdout holds the errors. */
function tsc(options: TscOptions) {
  const { dir, out, extra } = options;
  const result = spawnSync(config.tscPath, ["-p", dir, "--declaration", "--emitDeclarationOnly", "--declarationMap",
    "--noEmit", "false", "--noEmitOnError", "false", "--incremental", "false", "--composite", "false",
    "--outDir", out, "--pretty", "false", ...extra], { cwd: dir, encoding: "utf8", maxBuffer: 1 << 28, timeout: config.tscTimeoutMs, killSignal: "SIGKILL" });
  if (result.error) throw result.error;
  return result;
}

interface DeclaresOptions {
  dir: string;
}

/** Whether the project's own config emits declarations: `declaration` or `composite` set to true, read from `tsc --showConfig`. */
export function emitsDeclarations(showConfig: string): boolean {
  try {
    const options = JSON.parse(showConfig).compilerOptions ?? {};
    return options.declaration === true || options.composite === true;
  } catch {
    // Config that does not parse keeps every error.
    return true;
  }
}

/** Whether the project's config emits declarations, per the resolved config tsc prints. */
export function declares(options: DeclaresOptions): boolean {
  const result = spawnSync(config.tscPath, ["-p", options.dir, "--showConfig"], { cwd: options.dir, encoding: "utf8", timeout: config.tscTimeoutMs });
  // A config read that timed out or never started is not a result: guessing would keep or drop errors on no evidence.
  if (result.error) throw result.error;
  if (result.signal !== null) throw new Error(`tsc --showConfig was killed by ${result.signal}`);
  return emitsDeclarations(result.stdout ?? "");
}

interface DropDeclarationErrorsOptions {
  diags: Diag[];
  declares: boolean;
}

/**
 * TS4xxx, TS9xxx (isolatedDeclarations) and the non-portable-name errors TS2742 and TS2883 come only from the declaration
 * emit sarhad adds, so a project that emits no declarations gets none of them.
 */
export function dropDeclarationErrors(options: DropDeclarationErrorsOptions): Diag[] {
  const { diags, declares } = options;
  return declares ? diags : diags.filter((diag) => !/^(TS4\d{3}|TS9\d{3}|TS2742|TS2883)$/.test(diag.code));
}

interface ServerCommand {
  tscPath: string;
  cwd: string;
}

/** The real spawn of `tsc --lsp --stdio`. */
function unsafeSpawnServer(command: ServerCommand): ChildProcessWithoutNullStreams {
  return spawn(command.tscPath, ["--lsp", "--stdio"], { cwd: command.cwd });
}

interface TscChannelOptions extends ServerCommand {
  spawnServer?: typeof unsafeSpawnServer;
}

/** The project's tsc as an LSP channel. */
export function tscChannel(options: TscChannelOptions): Channel {
  const { spawnServer = unsafeSpawnServer } = options;
  const child = spawnServer({ tscPath: options.tscPath, cwd: options.cwd });
  // Its log goes to stderr; drained so a full pipe never blocks it.
  child.stderr.resume();
  // A write after the server has exited fails with EPIPE; the session learns of the exit from onExit.
  child.stdin.on("error", () => {});
  return {
    write(text) {
      child.stdin.write(text);
    },
    onData(listener) {
      child.stdout.on("data", listener);
    },
    onExit(listener) {
      child.on("exit", listener);
      child.on("error", listener);
    },
    kill() {
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    },
  };
}

/** The filesystem and child-process calls of the entry reader. `unsafeEntryIo` makes them for real; tests can pass others. */
export interface EntryIo {
  listFiles: (dir: string) => string[]; // the files git does not ignore, relative to dir
  isFile: (path: string) => boolean;
  readManifest: (path: string) => string | undefined; // undefined when the file is gone
  runChild: (input: string) => SpawnSyncReturns<string>;
}

function unsafeListFiles(dir: string): string[] {
  return gitFields(dir, { args: ["ls-files", "-co", "--exclude-standard", "-z"], input: "" });
}

function unsafeIsFile(path: string): boolean {
  return statSync(path, { throwIfNoEntry: false })?.isFile() ?? false;
}

function unsafeReadManifest(path: string): string | undefined {
  return existsSync(path) ? readFileSync(path, "utf8") : undefined;
}

/** The compiler child next to this file: compiler-child.ts in the repo, compiler-child.js in dist. */
function childFile(): string {
  const ext = extname(fileURLToPath(import.meta.url));
  return fileURLToPath(new URL(`./compiler-child${ext}`, import.meta.url));
}

function unsafeRunChild(input: string): SpawnSyncReturns<string> {
  return spawnSync(process.execPath, [childFile()], {
    input, encoding: "utf8", maxBuffer: 1 << 28, timeout: config.tscTimeoutMs, killSignal: "SIGKILL",
  });
}

export const unsafeEntryIo: EntryIo = {
  listFiles: unsafeListFiles,
  isFile: unsafeIsFile,
  readManifest: unsafeReadManifest,
  runChild: unsafeRunChild,
};

/** The `package.json` files under `dir` that git does not ignore, relative to it. */
function packageFiles(dir: string, io: EntryIo): string[] {
  return io.listFiles(dir).filter((file) => file === "package.json" || file.endsWith("/package.json"));
}

interface ProjectOfOptions {
  folder: string;
  top: string;
  isFile: (path: string) => boolean;
}

/** The nearest tsconfig.json from `folder` upward, stopping at `top`, which must hold one (the plugin applies only then). */
function projectOf(options: ProjectOfOptions): string {
  const { top, isFile } = options;
  let folder = options.folder;
  while (!isFile(join(folder, "tsconfig.json")) && folder !== top) folder = dirname(folder);
  return join(folder, "tsconfig.json");
}

interface SourceForOptions {
  dir: string;
  folder: string; // the package folder, relative to dir
  io: EntryIo;
}

/** The first target of an entry that has a TypeScript source, relative to the package folder. */
function sourceFor(entry: PackageEntry, options: SourceForOptions): string | undefined {
  const { dir, folder, io } = options;
  for (const target of entry.targets) {
    const source = sourceOf(target, { isFile: (path) => io.isFile(join(dir, folder, path)) });
    if (source !== undefined) return source;
  }
  return undefined;
}

interface EntryPlan {
  jobs: EntryJob[];
  files: Map<string, string>; // entry id -> source path relative to dir
  skipped: SkippedEntry[];
}

interface PlanEntriesOptions {
  dir: string;
  io: EntryIo;
}

/** The package entry points under `dir`: one job per entry with a TypeScript source, the rest skipped with a reason. */
function planEntries(options: PlanEntriesOptions): EntryPlan {
  const { dir, io } = options;
  const plan: EntryPlan = { jobs: [], files: new Map(), skipped: [] };
  for (const manifest of packageFiles(dir, io)) {
    const pkg = parsePackageJson(io.readManifest(join(dir, manifest)));
    if (pkg === undefined || typeof pkg.name !== "string") continue;
    const folder = posix.dirname(manifest);
    const project = projectOf({ folder: join(dir, folder), top: dir, isFile: io.isFile });
    for (const entry of entriesOf(pkg)) {
      if (entry.pattern) {
        plan.skipped.push({ id: entry.id, reason: "pattern" });
        continue;
      }
      const source = sourceFor(entry, { dir, folder, io });
      if (source === undefined) {
        plan.skipped.push({ id: entry.id, reason: "no TypeScript source" });
        continue;
      }
      const relativeSource = posix.join(folder, source);
      plan.files.set(entry.id, relativeSource);
      plan.jobs.push({ id: entry.id, file: join(dir, relativeSource), config: project });
    }
  }
  return plan;
}

/** The child's results by job id; a child that did not exit 0 with JSON on stdout gives none. */
function childResults(child: SpawnSyncReturns<string>): Map<string, ChildResult> {
  const results = new Map<string, ChildResult>();
  const failed = child.error !== undefined || child.status !== 0 || child.signal !== null;
  if (failed) return results;
  let parsed: ChildResult[];
  try {
    parsed = JSON.parse(child.stdout);
  } catch {
    return results;
  }
  for (const result of parsed) results.set(result.id, result);
  return results;
}

export interface ReadEntriesOptions {
  dir: string;
  io: EntryIo;
}

export interface ReadEntriesResult {
  entries: EntryExports[];
  skippedEntries: SkippedEntry[];
}

/** The exports of each planned entry, from one compiler child; a child that crashes or times out skips them all. */
export function readEntries(options: ReadEntriesOptions): ReadEntriesResult {
  const { dir, io } = options;
  const plan = planEntries({ dir, io });
  const skippedEntries = plan.skipped;
  if (plan.jobs.length === 0) return { entries: [], skippedEntries };
  const input: ChildInput = { top: dir, entries: plan.jobs };
  const results = childResults(io.runChild(JSON.stringify(input)));
  const entries: EntryExports[] = [];
  for (const [id, file] of plan.files) {
    const result = results.get(id);
    if (result === undefined) {
      skippedEntries.push({ id, reason: "compiler API failed" });
    } else if ("reason" in result) {
      skippedEntries.push({ id, reason: result.reason });
    } else {
      entries.push({ id, file, names: result.names });
    }
  }
  return { entries, skippedEntries };
}

export const typescript: Plugin = {
  id: "tsc",
  applies: (dir) => existsSync(join(dir, "tsconfig.json")),
  async snapshot(dir, work) {
    const t0 = Date.now();
    const warning = solutionWarning({ dir });
    if (warning) console.error(warning);
    const out = join(work, "dts");
    rmSync(out, { recursive: true, force: true });
    let run = tsc({ dir, out, extra: [] });
    let diags = parseDiags({ dir, stdout: run.stdout });
    // With no rootDir and an outDir, TypeScript 7 stops at TS5011 and reports no other errors: run again with rootDir set.
    if (diags.some((diag) => diag.code === "TS5011")) {
      run = tsc({ dir, out, extra: ["--rootDir", dir] });
      diags = parseDiags({ dir, stdout: run.stdout });
    }
    const stderr = run.stderr.trim();
    // A run killed by a signal, or exiting non-zero with no diagnostics or with stderr output, crashed: that is not a result.
    const killed = run.signal !== null;
    const exitedWithoutResult = run.status !== 0 && (diags.length === 0 || stderr !== "");
    if (killed || exitedWithoutResult) {
      throw new Error(`tsc crashed (status ${run.status}, signal ${run.signal}): ${stderr}`);
    }
    // The .d.ts.map names the source file, whatever rootDir/outDir layout the project uses.
    const api: ApiEntry[] = [];
    for (const f of walk(out).filter((f) => f.endsWith(".d.ts"))) {
      let src = f;
      try {
        const map = JSON.parse(readFileSync(f + ".map", "utf8"));
        src = resolve(dirname(f), map.sourceRoot ?? "", map.sources[0]);
      } catch { /* no map: keep the .d.ts path */ }
      const file = relative(dir, src);
      for (const entry of await dtsApi({ file: f, text: readFileSync(f, "utf8") })) api.push({ file, ...entry });
    }
    const reported = dropDeclarationErrors({ diags, declares: declares({ dir }) });
    const { entries, skippedEntries } = readEntries({ dir, io: unsafeEntryIo });
    return { plugin: "tsc", api, diags: reported, ms: Date.now() - t0, entries, skippedEntries };
  },
};
