// Adversarial cases for `start --replan` after scope file renames: mixed renames, text changes, new agents, duplicates and hints.
import { after, test } from "node:test";
import { dirname, join } from "node:path";
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";

const CLI = fileURLToPath(new URL("./cli.ts", import.meta.url));

interface Row { file: string; agents: string[]; creep: boolean }
interface Report { base: string; replans: number; changes: Row[]; warnings: string[] }
interface WriteOptions { files: Record<string, string> }
interface StartedOptions { scopes: Record<string, string> }
interface RenameOptions { from: string; to: string }
interface GitOptions { args: string[] }

const dirs: string[] = [];
after(() => { for (const dir of dirs) rmSync(dir, { recursive: true, force: true }); });

/** Runs the CLI with args and returns its result; output stays in memory. */
function cli(args: string[]) {
  return spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", timeout: 60_000 });
}

/** Runs git in dir and fails the test if git fails. */
function git(dir: string, options: GitOptions): void {
  const result = spawnSync("git", options.args, { cwd: dir, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
}

/** Writes the given files relative to dir, creating directories. */
function write(dir: string, options: WriteOptions): void {
  for (const file of Object.keys(options.files)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), options.files[file]);
  }
}

/** Renames a file inside dir. */
function rename(dir: string, options: RenameOptions): void {
  renameSync(join(dir, options.from), join(dir, options.to));
}

/** A committed repo with src/a.ts and src/b.ts, the given scope files, and started so there is a recorded base. */
function startedRepo(options: StartedOptions): string {
  const dir = mkdtempSync(join(tmpdir(), "sarhad-replan-review-"));
  dirs.push(dir);
  write(dir, { files: { "src/a.ts": "export function a(){return 1;}\n", "src/b.ts": "export function b(){return 2;}\n", ...options.scopes } });
  for (const args of [["init", "-q"], ["config", "user.email", "t@x"], ["config", "user.name", "t"], ["add", "-A"], ["commit", "-qm", "base"]]) git(dir, { args });
  assert.equal(cli(["start", dir]).status, 0);
  return dir;
}

/** The check --json report for dir; check exits 0 or 1 by design. */
function check(dir: string): Report {
  const result = cli(["check", dir, "--json"]);
  assert.ok(result.status === 0 || result.status === 1, `check exited ${result.status}: ${result.stderr}`);
  return JSON.parse(result.stdout);
}

test("a rename together with a text change in the same run counts as replan 1 and lists the agent as changed", () => {
  const dir = startedRepo({ scopes: { ".scopes/a.yaml": "src/a.ts: any\n" } });
  rename(dir, { from: ".scopes/a.yaml", to: ".scopes/a.yml" });
  write(dir, { files: { ".scopes/a.yml": "src/a.ts: {edit: [a]}\n" } });
  const replanned = cli(["start", "--replan", dir]);
  assert.equal(replanned.status, 0, replanned.stderr);
  assert.match(replanned.stdout, /\(replan 1\): dropped none; added none; changed a\n/);
  assert.equal(check(dir).replans, 1);
});

test("renaming a while b's text changes reports only b as changed and counts one replan", () => {
  const dir = startedRepo({ scopes: { ".scopes/a.yaml": "src/a.ts: any\n", ".scopes/b.yaml": "src/b.ts: any\n" } });
  rename(dir, { from: ".scopes/a.yaml", to: ".scopes/a.yml" });
  write(dir, { files: { ".scopes/b.yaml": "src/b.ts: {edit: [b]}\n" } });
  const replanned = cli(["start", "--replan", dir]);
  assert.equal(replanned.status, 0, replanned.stderr);
  assert.match(replanned.stdout, /\(replan 1\): dropped none; added none; changed b\n/);
  assert.equal(check(dir).replans, 1);
});

test("renaming a to b with the same text drops a, adds b and counts one replan", () => {
  const dir = startedRepo({ scopes: { ".scopes/a.yaml": "src/a.ts: any\n" } });
  rename(dir, { from: ".scopes/a.yaml", to: ".scopes/b.yml" });
  const replanned = cli(["start", "--replan", dir]);
  assert.equal(replanned.status, 0, replanned.stderr);
  assert.match(replanned.stdout, /\(replan 1\): dropped a; added b; changed none\n/);
  assert.equal(check(dir).replans, 1);
});

test("renaming a scope file after one replan keeps the replan count at 1", () => {
  const dir = startedRepo({ scopes: { ".scopes/a.yaml": "src/a.ts: any\n" } });
  write(dir, { files: { ".scopes/a.yaml": "src/a.ts: {edit: [a]}\n" } });
  assert.equal(cli(["start", "--replan", dir]).status, 0);
  assert.equal(check(dir).replans, 1);
  rename(dir, { from: ".scopes/a.yaml", to: ".scopes/a.yml" });
  const replanned = cli(["start", "--replan", dir]);
  assert.equal(replanned.status, 0, replanned.stderr);
  assert.equal(check(dir).replans, 1);
});

test("after a rename and start --replan, check's plan hint names the renamed .scopes/a.yml", () => {
  const dir = startedRepo({ scopes: { ".scopes/a.yaml": "src/a.ts: {edit: [a]}\n" } });
  rename(dir, { from: ".scopes/a.yaml", to: ".scopes/a.yml" });
  write(dir, { files: { "src/a.ts": "export function a(){return 1;}\nexport function z(){return 2;}\n" } });
  assert.equal(cli(["start", "--replan", dir]).status, 0);
  const result = cli(["check", dir]);
  assert.match(result.stdout, /in \.scopes\/a\.yml, then run/);
  assert.doesNotMatch(result.stdout, /a\.yaml/);
});

test("two files naming one agent refuse start --replan and leave the record as it was", () => {
  const dir = startedRepo({ scopes: { ".scopes/a.yaml": "src/a.ts: any\n" } });
  write(dir, { files: { ".scopes/a.yml": "src/a.ts: any\n" } });
  const replanned = cli(["start", "--replan", dir]);
  assert.equal(replanned.status, 2);
  assert.match(replanned.stderr, /both name agent a/);
  assert.equal(check(dir).replans, 0);
});
