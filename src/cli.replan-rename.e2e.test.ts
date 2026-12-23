// `start --replan` after a scope file is only renamed: the agent is unchanged, so no replan is counted and check still judges by agent a.
import { after, test } from "node:test";
import { dirname, join } from "node:path";
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";

const CLI = fileURLToPath(new URL("./cli.ts", import.meta.url));

type Row = { file: string; agents: string[]; creep: boolean };
type Report = { base: string; replans: number; changes: Row[]; warnings: string[] };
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

/** Writes files relative to dir, creating directories. */
function write(dir: string, files: Record<string, string>): void {
  for (const file of Object.keys(files)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), files[file]);
  }
}

/** A committed repo with src/a.ts, its scope .scopes/a.yaml, and started so there is a recorded base. */
function startedRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), "sarhad-replan-rename-"));
  dirs.push(dir);
  write(dir, { "src/a.ts": "export function a(){return 1;}\n", ".scopes/a.yaml": "src/a.ts: any\n" });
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

test("renaming a scope file without changing its text is not a replan and check still warns nothing about replacement", () => {
  const dir = startedRepo();
  write(dir, { "src/a.ts": "export function a(x: number){return 1;}\n" });
  renameSync(join(dir, ".scopes/a.yaml"), join(dir, ".scopes/a.yml"));
  assert.equal(readFileSync(join(dir, ".scopes/a.yml"), "utf8"), "src/a.ts: any\n");
  const replanned = cli(["start", "--replan", dir]);
  assert.equal(replanned.status, 0, replanned.stderr);
  assert.doesNotMatch(replanned.stdout, /changed a\b/);
  const head = spawnSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).stdout.trim();
  const shortHead = head.slice(0, 12);
  assert.equal(replanned.stdout, `scope files renamed on base ${shortHead}: a.yaml -> a.yml; nothing replaced\n`);
  const report = check(dir);
  assert.equal(report.replans, 0);
  assert.equal(report.warnings.some((warning) => /were replaced/.test(warning)), false);
  const row = report.changes.find((change) => change.file === "src/a.ts");
  assert.ok(row, "no row for src/a.ts");
  assert.deepEqual(row.agents, ["a"]);
  assert.equal(row.creep, false);
});

test("a text change to the scope file is still a replan and counts as replan 1", () => {
  const dir = startedRepo();
  write(dir, { "src/a.ts": "export function a(x: number){return 1;}\n" });
  write(dir, { ".scopes/a.yaml": "src/**: any\n" });
  const replanned = cli(["start", "--replan", dir]);
  assert.equal(replanned.status, 0, replanned.stderr);
  assert.match(replanned.stdout, /\(replan 1\): dropped none; added none; changed a\n/);
  assert.equal(check(dir).replans, 1);
});

test("a plain start after a scope file is only renamed is accepted, records the new name, and is not refused as removed", () => {
  const dir = startedRepo();
  renameSync(join(dir, ".scopes/a.yaml"), join(dir, ".scopes/a.yml"));
  const started = cli(["start", dir]);
  assert.equal(started.status, 0, started.stderr);
  assert.doesNotMatch(started.stderr, /removed since recorded/);
  assert.match(started.stdout, /^scope files renamed on base [0-9a-f]{12}: a\.yaml -> a\.yml; nothing replaced$/m);
  write(dir, { "src/a.ts": "export function a(x: number){return 1;}\n" });
  const report = check(dir);
  assert.equal(report.replans, 0);
  assert.deepEqual(report.changes.find((change) => change.file === "src/a.ts")?.agents, ["a"]);
});

test("a plain start with edits pending is refused when a scope file is only renamed, as it is without the rename", () => {
  const dir = startedRepo();
  write(dir, { "src/a.ts": "export function a(x: number){return 1;}\n" });
  const before = cli(["start", dir]);
  renameSync(join(dir, ".scopes/a.yaml"), join(dir, ".scopes/a.yml"));
  const renamed = cli(["start", dir]);
  assert.equal(renamed.status, 2, renamed.stdout);
  assert.match(renamed.stderr, /^working tree changed since base /);
  assert.equal(renamed.stderr, before.stderr);
  assert.equal(renamed.stdout, "");
  assert.deepEqual(check(dir).changes.find((change) => change.file === "src/a.ts")?.agents, ["a"]);
});

test("a start --keep-base after a scope file is only renamed is accepted, records the new name, and is not refused as removed", () => {
  const dir = startedRepo();
  write(dir, { "src/a.ts": "export function a(x: number){return 1;}\n" });
  renameSync(join(dir, ".scopes/a.yaml"), join(dir, ".scopes/a.yml"));
  const kept = cli(["start", "--keep-base", dir]);
  assert.equal(kept.status, 0, kept.stderr);
  assert.doesNotMatch(kept.stderr, /removed since recorded/);
  const head = spawnSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).stdout.trim();
  const shortHead = head.slice(0, 12);
  assert.ok(kept.stdout.startsWith(`scope files renamed on base ${shortHead}: a.yaml -> a.yml; nothing replaced\n`), kept.stdout);
  const report = check(dir);
  assert.equal(report.replans, 0);
  assert.deepEqual(report.changes.find((change) => change.file === "src/a.ts")?.agents, ["a"]);
});
