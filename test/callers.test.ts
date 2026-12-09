import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { parseArgs, USAGE } from "../src/args.ts";
import assert from "node:assert/strict";
import { split } from "../src/split/command.ts";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { tmpdir } from "node:os";

const CLI = fileURLToPath(new URL("../src/cli.ts", import.meta.url));

interface RunOptions {
  cwd: string;
}

interface Run {
  status: number | undefined;
  stdout: string;
  stderr: string;
}

function sarhad(args: string[], options: RunOptions): Run {
  const run = spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", cwd: options.cwd, timeout: 60_000 });
  return { status: run.status ?? undefined, stdout: run.stdout, stderr: run.stderr };
}

function git(args: string[], options: RunOptions): void {
  const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
  spawnSync("git", args, { cwd: options.cwd, encoding: "utf8", timeout: 60_000, env });
}

function repoWith(files: Record<string, string>): string {
  const repo = mkdtempSync(join(tmpdir(), "sarhad-callers-"));
  git(["init", "-q", "-b", "main"], { cwd: repo });
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(repo, path, ".."), { recursive: true });
    writeFileSync(join(repo, path), text);
  }
  git(["add", "-A"], { cwd: repo });
  git(["commit", "-qm", "base"], { cwd: repo });
  return repo;
}

const RUNNER = `import { execFileSync } from "node:child_process";

export function git(args: string[]): string {
  return execFileSync("git", args, { encoding: "utf8" });
}

export function head(): string {
  // git is called here
  return git(["rev-parse", "HEAD"]);
}
`;

const APP = `import { git } from "./git.ts";

const label = "git";

export function status(): string {
  return git(["status"]);
}

export class Repo {
  log(): string {
    return git(["log"]);
  }
}
`;

const OTHER = `export function unrelated(): number {
  return 1; // git
}
`;

const FILES = { "src/git.ts": RUNNER, "src/app.ts": APP, "src/other.ts": OTHER };

interface JsonUnit { file: string; lines?: [number, number]; entities: string[] }
interface JsonChunk { id: number; scope?: Record<string, unknown>; units: JsonUnit[] }
interface JsonReport { mode: string; symbol?: string; chunks: JsonChunk[]; warnings: string[] }

function report(run: Run): JsonReport {
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(run.stdout);
}

function shape(parsed: JsonReport) {
  return {
    mode: parsed.mode,
    symbol: parsed.symbol,
    chunks: parsed.chunks.map((chunk) => ({ id: chunk.id, scope: chunk.scope, units: chunk.units.map((unit) => [unit.file, unit.lines, unit.entities]) })),
  };
}

test("parseArgs: split callers takes --symbol as <file>::<name>", () => {
  assert.deepEqual(parseArgs(["split", "callers", "r", "--symbol", "src/git.ts::git", "--max-tokens", "500", "--out", "o"]),
    { ok: true, cmd: { kind: "split", mode: "callers", repo: "r", maxTokens: 500, json: false, paths: [], out: "o", symbol: { file: "src/git.ts", name: "git" } } });
});

function refusal(message: string) {
  return { ok: false, error: { message, usage: USAGE.split } };
}

test("parseArgs: split callers refuses a missing or malformed --symbol, and other modes refuse --symbol", () => {
  const argvs = [
    ["split", "callers", "--max-tokens", "9"],
    ["split", "callers", "--max-tokens", "9", "--symbol", ""],
    ["split", "callers", "--max-tokens", "9", "--symbol", "src/git.ts"],
    ["split", "implement", "--max-tokens", "9", "--symbol", "src/git.ts::git"],
  ];
  assert.deepEqual(argvs.map((argv) => parseArgs(argv)), [
    refusal("split callers needs --symbol <file>::<name>"),
    refusal("--symbol needs a value"),
    refusal('--symbol must be <file>::<name>, not "src/git.ts"'),
    refusal("--symbol is for split callers, not implement"),
  ]);
});

test("split callers: each caller's top-level code, in file and line order, with a scope of exactly those entities", () => {
  const repo = repoWith(FILES);
  const parsed = report(sarhad(["split", "callers", ".", "--symbol", "src/git.ts::git", "--max-tokens", "4000", "--json"], { cwd: repo }));
  assert.deepEqual(shape(parsed), {
    mode: "callers",
    symbol: "src/git.ts::git",
    chunks: [{
      id: 1,
      scope: { "src/app.ts": { edit: ["status", "Repo"] }, "src/git.ts": { edit: ["head"] } },
      units: [
        ["src/app.ts", [1, 1], ["<top-level>"]],
        ["src/app.ts", [5, 7], ["status"]],
        ["src/app.ts", [9, 13], ["Repo"]],
        ["src/git.ts", [7, 10], ["head"]],
      ],
    }],
  });
});

test("split callers --out: marks the lines that name the symbol, and the scopes pass sarhad scopes", () => {
  const repo = repoWith(FILES);
  const out = mkdtempSync(join(tmpdir(), "sarhad-callers-out-"));
  const run = sarhad(["split", "callers", ".", "--symbol", "src/git.ts::git", "--max-tokens", "260", "--out", out], { cwd: repo });
  assert.equal(run.status, 0, run.stderr);
  const written = readdirSync(out).sort();
  const chunkFiles = written.filter((name) => name.endsWith(".md"));
  const texts = chunkFiles.map((name) => readFileSync(join(out, name), "utf8"));
  const markdown = texts.join("\n");
  const marked = markdown.split("\n").filter((line) => line.startsWith("> "));
  assert.deepEqual(marked, ['> import { git } from "./git.ts";', '>   return git(["status"]);', '>     return git(["log"]);', '>   return git(["rev-parse", "HEAD"]);']);
  assert.match(markdown, /^ {4}\/\/ git is called here$/m);
  assert.match(markdown, /^Symbol: src\/git\.ts::git$/m);
  const yamls = written.filter((name) => name.endsWith(".yaml"));
  const listed = written.join(", ");
  assert.ok(yamls.length > 1, `expected several chunks at a small budget, got ${listed}`);
  mkdirSync(join(repo, ".scopes"));
  for (const name of yamls) cpSync(join(out, name), join(repo, ".scopes", name));
  const scopes = sarhad(["scopes", "."], { cwd: repo });
  assert.equal(scopes.status, 0, scopes.stdout + scopes.stderr);
});

test("split callers: a symbol that is not there is a usage error", () => {
  const repo = repoWith(FILES);
  const missingFile = sarhad(["split", "callers", ".", "--symbol", "src/none.ts::git", "--max-tokens", "4000"], { cwd: repo });
  const missingName = sarhad(["split", "callers", ".", "--symbol", "src/git.ts::nope", "--max-tokens", "4000"], { cwd: repo });
  assert.deepEqual([missingFile.status, missingFile.stderr, missingName.status, missingName.stderr], [
    2, "sarhad: --symbol src/none.ts: no such file in the repository\n",
    2, "sarhad: --symbol src/git.ts::nope: src/git.ts has no top-level nope\n",
  ]);
});

test("split callers: a symbol nothing else names has nothing to split", () => {
  const repo = repoWith(FILES);
  const run = sarhad(["split", "callers", ".", "--symbol", "src/other.ts::unrelated", "--max-tokens", "4000"], { cwd: repo });
  assert.deepEqual([run.status, run.stdout], [0, "result: nothing to split (nothing names the symbol outside its definition)\n"]);
});

test("split callers: two cases of a suite whose title holds :: share one scope name, so they share a chunk and the scopes pass", () => {
  const tests = ['import { git } from "./git.ts";', 'describe("Repo::log", () => {', '  test("one", () => { git(["a"]); });', '  test("two", () => { git(["b"]); });', "});", ""];
  const repo = repoWith({ "src/git.ts": RUNNER, "src/repo.test.ts": tests.join("\n") });
  const out = mkdtempSync(join(tmpdir(), "sarhad-callers-out-"));
  const run = sarhad(["split", "callers", ".", "--symbol", "src/git.ts::git", "--max-tokens", "160", "--out", out], { cwd: repo });
  assert.equal(run.status, 0, run.stderr);
  const yamls = readdirSync(out).filter((name) => name.endsWith(".yaml"));
  mkdirSync(join(repo, ".scopes"));
  for (const name of yamls) cpSync(join(out, name), join(repo, ".scopes", name));
  const scopes = sarhad(["scopes", "."], { cwd: repo });
  assert.equal(scopes.status, 0, scopes.stdout + scopes.stderr);
});

test("split callers without a symbol is a usage error, not a crash", async () => {
  const repo = repoWith(FILES);
  const outcome = await split({ mode: "callers", repo: ".", maxTokens: 4000, json: false, paths: [] }, { repo });
  assert.deepEqual(outcome, { exit: 2, stderr: "split callers needs --symbol <file>::<name>" });
});
