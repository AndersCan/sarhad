/** End-to-end: `sarhad rebase HEAD` refuses every path of the branch's own commits that `check` reports as CREEP for want of a scope. */
import { after, test } from "node:test";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";

const CLI = fileURLToPath(new URL("./cli.ts", import.meta.url));
const dirs: string[] = [];
after(() => { for (const dir of dirs) rmSync(dir, { recursive: true, force: true }); });

function cli(args: string[]) {
  return spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", timeout: 60_000 });
}

interface GitOptions { args: string[] }
function git(dir: string, options: GitOptions): void {
  const result = spawnSync("git", options.args, { cwd: dir, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
}

function write(dir: string, files: Record<string, string>): void {
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), text);
  }
}

/** A started repo with src/money.ts and src/other.ts; `scope` is the one scope file's text, none when absent. */
function startedRepo(scope?: string): string {
  const dir = mkdtempSync(join(tmpdir(), "sarhad-rebase-head-"));
  dirs.push(dir);
  write(dir, { "src/money.ts": "export const money = 1;\n", "src/other.ts": "export const other = 1;\n" });
  for (const args of [["init", "-q", "-b", "main"], ["config", "user.email", "t@x"], ["config", "user.name", "t"], ["add", "-A"], ["commit", "-qm", "base"]]) git(dir, { args });
  if (scope !== undefined) write(dir, { ".scopes/fill.yaml": scope });
  const started = cli(["start", dir]);
  assert.equal(started.status, 0, started.stderr);
  return dir;
}

/** Commits an edit of src/other.ts, which no scope of these tests claims. */
function commitOther(dir: string): void {
  write(dir, { "src/other.ts": "export const other = 2;\n" });
  git(dir, { args: ["commit", "-qm", "other", "--", "src/other.ts"] });
}

/** `rebase HEAD` given `folder` refuses, naming src/other.ts alone, and moves nothing. */
function assertRefusesOther(folder: string): void {
  const refused = cli(["rebase", "HEAD", folder]);
  assert.equal(refused.status, 2, refused.stdout);
  assert.match(refused.stderr, /over 1 path no scope claims.*\n {2}src\/other\.ts\n.*nothing moved/);
}

test("with no scope recorded, rebase HEAD refuses the branch's own commit", () => {
  const dir = startedRepo();
  commitOther(dir);
  assertRefusesOther(dir);
});

test("a scope that grants nothing on a path does not claim it for rebase HEAD", () => {
  const dir = startedRepo("src/money.ts: any\nsrc/other.ts: {}\n");
  commitOther(dir);
  assertRefusesOther(dir);
});

test("an edit made by hand inside a merge commit is refused, the merged files are not", () => {
  const dir = startedRepo("src/money.ts: any\n");
  git(dir, { args: ["switch", "-qc", "side"] });
  write(dir, { "src/money.ts": "export const money = 2;\n" });
  git(dir, { args: ["commit", "-qm", "money", "--", "src/money.ts"] });
  git(dir, { args: ["switch", "-q", "main"] });
  git(dir, { args: ["merge", "-q", "--no-ff", "--no-commit", "side"] });
  write(dir, { "src/other.ts": "export const other = 2;\n" });
  git(dir, { args: ["add", "src/other.ts"] });
  git(dir, { args: ["commit", "-qm", "merge side"] });
  assertRefusesOther(dir);
});

test("with diff.relative=true and a subfolder given, a path outside the folder is refused too", () => {
  const dir = startedRepo("src/money.ts: any\n");
  mkdirSync(join(dir, "docs"));
  git(dir, { args: ["config", "diff.relative", "true"] });
  commitOther(dir);
  assertRefusesOther(join(dir, "docs"));
});

test("a failing post-checkout hook does not stop rebase", () => {
  const dir = startedRepo("src/money.ts: any\n");
  const hook = join(dir, ".git/hooks/post-checkout");
  write(dir, { ".git/hooks/post-checkout": "#!/bin/sh\nexit 1\n" });
  chmodSync(hook, 0o755);
  write(dir, { "src/money.ts": "export const money = 2;\n" });
  git(dir, { args: ["commit", "-qm", "money", "--", "src/money.ts"] });
  const moved = cli(["rebase", "HEAD", dir]);
  assert.equal(moved.status, 0, moved.stderr);
  assert.match(moved.stdout, /base moved/);
});
