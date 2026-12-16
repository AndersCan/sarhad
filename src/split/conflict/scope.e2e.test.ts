import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { tmpdir } from "node:os";

const CLI = fileURLToPath(new URL("../../cli.ts", import.meta.url));
const ENV = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };

interface RunOptions {
  args: string[];
}

function git(repo: string, options: RunOptions): string {
  return spawnSync("git", options.args, { cwd: repo, encoding: "utf8", env: ENV, timeout: 60_000 }).stdout.trim();
}

function sarhad(repo: string, options: RunOptions) {
  return spawnSync(process.execPath, [CLI, ...options.args], { cwd: repo, encoding: "utf8", timeout: 60_000 });
}

interface CommitOptions {
  files: Record<string, string>;
  message: string;
}

function commit(repo: string, options: CommitOptions): void {
  for (const [path, text] of Object.entries(options.files)) writeFileSync(join(repo, path), text);
  git(repo, { args: ["add", "-A"] });
  git(repo, { args: ["commit", "-qm", options.message] });
}

interface MergedOptions {
  base: string;
  main: string;
  feature: string;
}

/** A repo mid-merge of feature into main: money.ts conflicts, and other.ts, changed on feature alone, is staged clean. */
function midMerge(options: MergedOptions): string {
  const repo = mkdtempSync(join(tmpdir(), "sarhad-scope-"));
  git(repo, { args: ["init", "-q", "-b", "main"] });
  commit(repo, { files: { "money.ts": options.base, "other.ts": "export const other = 1;\n" }, message: "base" });
  git(repo, { args: ["checkout", "-qb", "feature"] });
  commit(repo, { files: { "money.ts": options.feature, "other.ts": "export const other = 2;\n" }, message: "fills" });
  git(repo, { args: ["checkout", "-q", "main"] });
  commit(repo, { files: { "money.ts": options.main }, message: "main change" });
  git(repo, { args: ["merge", "feature"] });
  return repo;
}

/**
 * Splits, puts the one chunk's scope in .scopes, and starts. `start` counts the files git merged clean as uncommitted
 * edits outside every scope, so they get a scope of their own.
 */
function startFromChunk(repo: string): string {
  const split = sarhad(repo, { args: ["split", "conflict", ".", "--max-tokens", "8000", "--out", ".git/chunks"] });
  assert.equal(split.status, 0, split.stderr);
  mkdirSync(join(repo, ".scopes"));
  copyFileSync(join(repo, ".git/chunks/chunk-01.yaml"), join(repo, ".scopes/c1.yaml"));
  const merged = git(repo, { args: ["diff", "--cached", "--name-only", "--diff-filter=u"] });
  assert.equal(merged, "other.ts");
  writeFileSync(join(repo, ".scopes/merged.yaml"), `${merged}: any\n`);
  const start = sarhad(repo, { args: ["start", "."] });
  assert.equal(start.status, 0, start.stderr);
  return readFileSync(join(repo, ".scopes/c1.yaml"), "utf8");
}

const KEEP = "\nexport function keep(): number {\n  return 1;\n}\n";
const BASE = `export function add(a: number, b: number): number {\n  return a + b;\n}\n\nexport function format(n: number): string {\n  return \`$\${n}\`;\n}\n${KEEP}`;
const MAIN = BASE.replace("a + b;", "b + a;").replace("`$${n}`", "`$${n.toFixed(2)}`");
const FEATURE = BASE.replace("a + b;", "a + b + 0;").replace("`$${n}`", "`USD ${n}`");
const RESOLVED = BASE.replace("a + b;", "b + a + 0;").replace("`$${n}`", "`USD ${n.toFixed(2)}`");

test("conflict scope: the chunk's scope names the entities its block touches as check reads the file, and check passes the resolution", () => {
  const repo = midMerge({ base: BASE, main: MAIN, feature: FEATURE });
  // The block spans both functions; with its markers, the file reads as add, format and a second format.
  assert.equal(startFromChunk(repo), 'money.ts: { edit: [add, format, "format#2"] }\n');
  writeFileSync(join(repo, "money.ts"), RESOLVED);
  const check = sarhad(repo, { args: ["check", "."] });
  assert.equal(check.status, 0, check.stdout + check.stderr);
});

test("conflict scope: an edit outside the chunk's blocks is CREEP", () => {
  const repo = midMerge({ base: BASE, main: MAIN, feature: FEATURE });
  startFromChunk(repo);
  writeFileSync(join(repo, "money.ts"), RESOLVED.replace("return 1;", "return 2;"));
  const check = sarhad(repo, { args: ["check", "."] });
  assert.equal(check.status, 1, check.stdout + check.stderr);
  assert.match(check.stdout, /keep .*CREEP/);
});

test("conflict scope: a block where each side added a function lets the chunk add, so keeping both passes check", () => {
  const head = "export function first(): number {\n  return 1;\n}\n";
  const ours = `${head}\nexport function fromMain(): number {\n  return 2;\n}\n`;
  const theirs = `${head}\nexport function fromFeature(): number {\n  return 3;\n}\n`;
  const repo = midMerge({ base: head, main: ours, feature: theirs });
  // With its markers the block reads as top-level statements, so `check` will see both functions as new.
  assert.equal(startFromChunk(repo), "money.ts: { edit: [fromFeature, fromMain], add: true }\n");
  writeFileSync(join(repo, "money.ts"), `${ours}\nexport function fromFeature(): number {\n  return 3;\n}\n`);
  const check = sarhad(repo, { args: ["check", "."] });
  assert.equal(check.status, 0, check.stdout + check.stderr);
});
