import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { conflictState, zdiff3Conflict } from "../../git.ts";
import { describeSides } from "./sides.ts";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { tmpdir } from "node:os";

const CLI = fileURLToPath(new URL("../../cli.ts", import.meta.url));
const IDENTITY = { GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };

interface GitOptions {
  args: string[];
  env?: NodeJS.ProcessEnv;
}

function git(repo: string, options: GitOptions): string {
  return spawnSync("git", options.args, { cwd: repo, encoding: "utf8", env: { ...process.env, ...IDENTITY, ...options.env }, timeout: 60_000 }).stdout.trim();
}

function sarhad(repo: string, options: GitOptions): ReturnType<typeof spawnSync> {
  return spawnSync(process.execPath, [CLI, ...options.args], { cwd: repo, encoding: "utf8", timeout: 60_000 });
}

interface CommitOptions {
  text: string;
  message: string;
}

function commit(repo: string, options: CommitOptions): void {
  writeFileSync(join(repo, "x.ts"), options.text);
  git(repo, { args: ["commit", "-qam", options.message] });
}

test("conflictState: a cherry-pick that conflicts while a rebase is stopped (break) names the picked commit as the lower side", () => {
  const repo = mkdtempSync(join(tmpdir(), "sarhad-review-"));
  git(repo, { args: ["init", "-q", "-b", "main"] });
  writeFileSync(join(repo, "x.ts"), "a\nb\nc\n");
  git(repo, { args: ["add", "-A"] });
  git(repo, { args: ["commit", "-qm", "base"] });
  git(repo, { args: ["checkout", "-qb", "other"] });
  commit(repo, { text: "a\nOTHER\nc\n", message: "other change" });
  const picked = git(repo, { args: ["rev-parse", "--short=7", "HEAD"] });
  git(repo, { args: ["checkout", "-q", "main"] });
  commit(repo, { text: "a\nMAIN\nc\n", message: "main change" });
  commit(repo, { text: "a\nMAIN\nc\nd\n", message: "main more" });
  git(repo, { args: ["rebase", "-i", "HEAD~1"], env: { GIT_SEQUENCE_EDITOR: "sed -i '1i break'" } });
  git(repo, { args: ["cherry-pick", "other"] });
  assert.match(readFileSync(join(repo, "x.ts"), "utf8"), new RegExp(`>>>>>>> ${picked}`));
  const sides = describeSides(conflictState(repo));
  assert.match(sides.lower, new RegExp(picked));
});

test("zdiff3Conflict: a repository whose path holds a colon still re-creates the conflict with its base", () => {
  const repo = join(mkdtempSync(join(tmpdir(), "sarhad-review-")), "a:b");
  mkdirSync(repo);
  git(repo, { args: ["init", "-q", "-b", "main"] });
  writeFileSync(join(repo, "x.ts"), "a\nb\nc\n");
  git(repo, { args: ["add", "-A"] });
  git(repo, { args: ["commit", "-qm", "base"] });
  git(repo, { args: ["checkout", "-qb", "feature"] });
  commit(repo, { text: "a\nBB\nc\n", message: "theirs" });
  git(repo, { args: ["checkout", "-q", "main"] });
  commit(repo, { text: "a\nB\nc\n", message: "ours" });
  git(repo, { args: ["merge", "feature"] });
  const entries = [];
  for (const line of git(repo, { args: ["ls-files", "-u", "-z"] }).split("\0")) {
    if (line === "") continue;
    const [mode, sha, stage] = line.slice(0, line.indexOf("\t")).split(" ");
    entries.push({ stage: Number(stage), mode, sha });
  }
  assert.equal(entries.length, 3);
  const rendered = zdiff3Conflict(repo, { file: "x.ts", entries });
  assert.match(rendered ?? "<undefined>", /\|\|\|\|\|\|\| [^\n]*\nb\n=======/);
});

test("split conflict: a CRLF checkout (eol=crlf) of an LF-stored file still shows each block's base", () => {
  const repo = mkdtempSync(join(tmpdir(), "sarhad-review-"));
  git(repo, { args: ["init", "-q", "-b", "main"] });
  writeFileSync(join(repo, ".gitattributes"), "* text eol=crlf\n");
  writeFileSync(join(repo, "x.ts"), "a\nb\nc\n");
  git(repo, { args: ["add", "-A"] });
  git(repo, { args: ["commit", "-qm", "base"] });
  git(repo, { args: ["checkout", "-qb", "feature"] });
  writeFileSync(join(repo, "x.ts"), "a\nBB\nc\n");
  git(repo, { args: ["commit", "-qam", "theirs"] });
  git(repo, { args: ["checkout", "-q", "main"] });
  writeFileSync(join(repo, "x.ts"), "a\nB\nc\n");
  git(repo, { args: ["commit", "-qam", "ours"] });
  git(repo, { args: ["merge", "feature"] });
  assert.match(readFileSync(join(repo, "x.ts"), "utf8"), /<<<<<<< HEAD\r\n/);
  const run = spawnSync(process.execPath, [CLI, "split", "conflict", ".", "--max-tokens", "8000", "--out", "out"], { cwd: repo, encoding: "utf8", timeout: 60_000 });
  assert.equal(run.status, 0, run.stderr);
  const chunk = readFileSync(join(repo, "out", "chunk-01.md"), "utf8");
  assert.doesNotMatch(chunk, /Base: not shown/);
  assert.match(chunk, /Base:\n\n```\nb\r?\n```/);
});

test("describeSides: a rebase onto a commit only a tag points at does not call the tag a branch", () => {
  const repo = mkdtempSync(join(tmpdir(), "sarhad-review-"));
  git(repo, { args: ["init", "-q", "-b", "main"] });
  writeFileSync(join(repo, "x.ts"), "a\nb\nc\n");
  git(repo, { args: ["add", "-A"] });
  git(repo, { args: ["commit", "-qm", "base"] });
  git(repo, { args: ["checkout", "-qb", "feature"] });
  commit(repo, { text: "a\nBB\nc\n", message: "theirs" });
  git(repo, { args: ["checkout", "-q", "main"] });
  commit(repo, { text: "a\nB\nc\n", message: "ours" });
  git(repo, { args: ["tag", "v1"] });
  git(repo, { args: ["commit", "-q", "--allow-empty", "-m", "later"] });
  git(repo, { args: ["checkout", "-q", "feature"] });
  git(repo, { args: ["rebase", "v1"] });
  const sides = describeSides(conflictState(repo));
  assert.match(sides.upper, /^v1 /);
  assert.doesNotMatch(sides.upper, /the branch being rebased onto/);
});

test("conflict scope: a conflicted file named with `*` does not open its scope to other files the name matches as a glob", () => {
  const repo = mkdtempSync(join(tmpdir(), "sarhad-review-"));
  git(repo, { args: ["init", "-q", "-b", "main"] });
  writeFileSync(join(repo, "n*.txt"), "a\nb\n");
  writeFileSync(join(repo, "nb.txt"), "keep\n");
  git(repo, { args: ["add", "-A"] });
  git(repo, { args: ["commit", "-qm", "base"] });
  git(repo, { args: ["checkout", "-qb", "feature"] });
  writeFileSync(join(repo, "n*.txt"), "AA\nb\n");
  git(repo, { args: ["commit", "-qam", "theirs"] });
  git(repo, { args: ["checkout", "-q", "main"] });
  writeFileSync(join(repo, "n*.txt"), "A\nb\n");
  git(repo, { args: ["commit", "-qam", "ours"] });
  git(repo, { args: ["merge", "feature"] });
  const split = sarhad(repo, { args: ["split", "conflict", ".", "--max-tokens", "8000", "--out", ".git/chunks"] });
  assert.equal(split.status, 0, String(split.stderr));
  mkdirSync(join(repo, ".scopes"));
  copyFileSync(join(repo, ".git/chunks/chunk-01.yaml"), join(repo, ".scopes/c1.yaml"));
  const start = sarhad(repo, { args: ["start", "."] });
  assert.equal(start.status, 0, String(start.stderr));
  writeFileSync(join(repo, "n*.txt"), "A\nb\n");
  writeFileSync(join(repo, "nb.txt"), "changed\n");
  const check = sarhad(repo, { args: ["check", "."] });
  assert.equal(check.status, 1, `nb.txt is outside the chunk's blocks, so its edit must be CREEP:\n${String(check.stdout)}`);
});

test("conflictState: a merge the user starts while a rebase is stopped (break) is not called the rebase re-doing a merge commit", () => {
  const repo = mkdtempSync(join(tmpdir(), "sarhad-review-"));
  git(repo, { args: ["init", "-q", "-b", "main"] });
  writeFileSync(join(repo, "x.ts"), "a\nb\nc\n");
  git(repo, { args: ["add", "-A"] });
  git(repo, { args: ["commit", "-qm", "base"] });
  git(repo, { args: ["checkout", "-qb", "other"] });
  commit(repo, { text: "a\nOTHER\nc\n", message: "other change" });
  const picked = git(repo, { args: ["rev-parse", "--short=7", "HEAD"] });
  git(repo, { args: ["checkout", "-q", "main"] });
  commit(repo, { text: "a\nMAIN\nc\n", message: "main change" });
  commit(repo, { text: "a\nMAIN\nc\nd\n", message: "main more" });
  git(repo, { args: ["rebase", "-i", "HEAD~1"], env: { GIT_SEQUENCE_EDITOR: "sed -i '1i break'" } });
  git(repo, { args: ["merge", "other"] });
  assert.match(readFileSync(join(repo, "x.ts"), "utf8"), />>>>>>> other/);
  const sides = describeSides(conflictState(repo));
  assert.match(sides.lower, new RegExp(picked));
  assert.doesNotMatch(sides.lower, /merged in again by your merge commit/);
});

test("conflict scope: a starred file left out of its chunk's scope is warned about, since resolving it is then CREEP", () => {
  const repo = mkdtempSync(join(tmpdir(), "sarhad-review-"));
  git(repo, { args: ["init", "-q", "-b", "main"] });
  writeFileSync(join(repo, "n*.txt"), "a\nb\n");
  git(repo, { args: ["add", "-A"] });
  git(repo, { args: ["commit", "-qm", "base"] });
  git(repo, { args: ["checkout", "-qb", "feature"] });
  writeFileSync(join(repo, "n*.txt"), "AA\nb\n");
  git(repo, { args: ["commit", "-qam", "theirs"] });
  git(repo, { args: ["checkout", "-q", "main"] });
  writeFileSync(join(repo, "n*.txt"), "A\nb\n");
  git(repo, { args: ["commit", "-qam", "ours"] });
  git(repo, { args: ["merge", "feature"] });
  const split = sarhad(repo, { args: ["split", "conflict", ".", "--max-tokens", "8000", "--out", ".git/chunks"] });
  assert.equal(split.status, 0, String(split.stderr));
  mkdirSync(join(repo, ".scopes"));
  copyFileSync(join(repo, ".git/chunks/chunk-01.yaml"), join(repo, ".scopes/c1.yaml"));
  const start = sarhad(repo, { args: ["start", "."] });
  assert.equal(start.status, 0, String(start.stderr));
  writeFileSync(join(repo, "n*.txt"), "A\nb\n");
  const check = sarhad(repo, { args: ["check", "."] });
  // Resolving the chunk's own block is CREEP; split must at least say the scope leaves the file out.
  assert.match(String(check.stdout), /CREEP/);
  assert.match(String(split.stdout) + String(split.stderr), /WARN.*n\*\.txt/);
});
