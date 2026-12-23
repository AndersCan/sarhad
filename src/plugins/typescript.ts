// TypeScript 7 (native). One tsc run per checkout gives both the errors and the .d.ts API:
// declaration emit type-checks the whole program.
import { type ChildProcessWithoutNullStreams, spawn, spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join, resolve, relative, dirname } from "node:path";
import { config } from "../config.ts";
import { extract } from "../entities.ts";
import type { Channel } from "../lsp/session.ts";
import type { Plugin, Diag, ApiEntry } from "./types.ts";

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
    return { plugin: "tsc", api, diags: reported, ms: Date.now() - t0 };
  },
};
