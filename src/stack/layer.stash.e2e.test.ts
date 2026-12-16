// Scope layers after `git stash`: the tree equals HEAD, but a plain `start` must keep the recorded snapshot base and its plan.
import { after, test } from "node:test";
import { dirname, join } from "node:path";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";

const CLI = fileURLToPath(new URL("../cli.ts", import.meta.url));

const dirs: string[] = [];
after(() => { for (const dir of dirs) rmSync(dir, { recursive: true, force: true }); });

const BASE: Record<string, string> = {
  "tsconfig.json": `{ "compilerOptions": { "strict": true, "target": "es2022", "module": "nodenext", "declaration": true, "skipLibCheck": true }, "include": ["src"] }\n`,
  "src/a.ts": "export const a = 1;\n",
  "src/b.ts": "export const b = 1;\n",
  "README.md": "# notes\n",
};

interface Row { file: string; agents: string[]; creep: boolean }
interface Report { base: string; replans: number; changes: Row[] }
interface GitOptions { args: string[] }
interface EditOptions { file: string; before: string; replacement: string }
interface AgentsOfOptions { file: string }

function cli(args: string[]) {
  return spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", timeout: 60_000 });
}

function git(dir: string, options: GitOptions): void {
  const result = spawnSync("git", options.args, { cwd: dir, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
}

function revParseHead(dir: string): string {
  const result = spawnSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

/** A committed repo with the base files and the given files. Not yet started. */
function init(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "sarhad-stash-"));
  dirs.push(dir);
  write(dir, { ...BASE, ...files });
  for (const args of [["init", "-q"], ["config", "user.email", "t@x"], ["config", "user.name", "t"], ["add", "-A"], ["commit", "-qm", "base"]]) git(dir, { args });
  return dir;
}

function write(dir: string, files: Record<string, string>): void {
  for (const file of Object.keys(files)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), files[file]);
  }
}

function edit(dir: string, options: EditOptions): void {
  const text = readFileSync(join(dir, options.file), "utf8");
  assert.ok(text.includes(options.before), `${options.file} does not contain ${JSON.stringify(options.before)}`);
  writeFileSync(join(dir, options.file), text.replace(options.before, options.replacement));
}

function check(dir: string): { status: number; report: Report } {
  const result = cli(["check", dir, "--json"]);
  assert.ok(result.status === 0 || result.status === 1, `check exited ${result.status}: ${result.stderr}`);
  const report: Report = JSON.parse(result.stdout);
  return { status: result.status ?? -1, report };
}

function creepOf(report: Report, options: AgentsOfOptions): boolean {
  const row = report.changes.find((change) => change.file === options.file);
  assert.ok(row, `no row for ${options.file}`);
  return row.creep;
}

/**
 * Common setup: scope x.yaml, edit a.ts, start (snapshot base), edit b.ts, check shows b.ts creep,
 * then stash. Returns the dir and the snapshot base reported before the stash.
 */
function stashedAfterSnapshot(): { dir: string; base: string } {
  const dir = init({ ".scopes/x.yaml": "src/a.ts: any\n" });
  edit(dir, { file: "src/a.ts", before: "= 1", replacement: "= 2" });
  const started = cli(["start", dir]);
  assert.equal(started.status, 0, started.stderr);
  edit(dir, { file: "src/b.ts", before: "= 1", replacement: "= 2" });
  const before = check(dir);
  assert.equal(creepOf(before.report, { file: "src/b.ts" }), true, "b.ts should be creep before the stash");
  git(dir, { args: ["stash"] });
  return { dir, base: before.report.base };
}

test("A: start with a widened scope after git stash exits 2 and keeps the snapshot base", () => {
  const { dir, base } = stashedAfterSnapshot();
  write(dir, { ".scopes/x.yaml": "src/**: any\n" });
  const restarted = cli(["start", dir]);
  assert.equal(restarted.status, 2, restarted.stdout + restarted.stderr);
  assert.match(restarted.stderr, /--replan/);
  git(dir, { args: ["stash", "pop"] });
  const checked = check(dir);
  assert.equal(checked.status, 1);
  assert.equal(creepOf(checked.report, { file: "src/b.ts" }), true);
  assert.equal(checked.report.replans, 0);
  assert.equal(checked.report.base, base);
});

test("B: start with a new non-widening scope after git stash adds it as a layer on the snapshot base", () => {
  const { dir, base } = stashedAfterSnapshot();
  write(dir, { ".scopes/y.yaml": "src/c.ts: any\n" });
  const restarted = cli(["start", dir]);
  assert.equal(restarted.status, 0, restarted.stderr);
  const short = base.slice(0, 12);
  assert.ok(restarted.stdout.includes(`scopes added to base ${short}: y`), `stdout was: ${restarted.stdout}`);
  git(dir, { args: ["stash", "pop"] });
  const checked = check(dir);
  assert.equal(checked.report.base, base);
  assert.equal(creepOf(checked.report, { file: "src/b.ts" }), true);
});

test("C: start --replan after git stash replaces the plan on the snapshot base and counts one replan", () => {
  const { dir, base } = stashedAfterSnapshot();
  write(dir, { ".scopes/x.yaml": "src/**: any\n" });
  const replanned = cli(["start", "--replan", dir]);
  assert.equal(replanned.status, 0, replanned.stderr);
  git(dir, { args: ["stash", "pop"] });
  const checked = check(dir);
  assert.equal(checked.report.replans, 1);
  assert.equal(checked.status, 0);
  assert.equal(checked.report.base, base);
});

test("D: plain start after git stash with unchanged scopes keeps the snapshot base", () => {
  const { dir, base } = stashedAfterSnapshot();
  const restarted = cli(["start", dir]);
  assert.equal(restarted.status, 0, restarted.stderr);
  const short = base.slice(0, 12);
  assert.ok(restarted.stdout.includes(`scopes unchanged since recorded on base ${short}; base kept`), `stdout was: ${restarted.stdout}`);
  git(dir, { args: ["stash", "pop"] });
  const checked = check(dir);
  assert.equal(checked.report.base, base);
  assert.equal(creepOf(checked.report, { file: "src/b.ts" }), true);
});

test("E: with no plan recorded, start after git stash records HEAD as the base (nothing lost)", () => {
  const dir = init({});
  edit(dir, { file: "src/a.ts", before: "= 1", replacement: "= 2" });
  const started = cli(["start", dir]);
  assert.equal(started.status, 0, started.stderr);
  git(dir, { args: ["stash"] });
  write(dir, { ".scopes/x.yaml": "src/a.ts: any\n" });
  const restarted = cli(["start", dir]);
  assert.equal(restarted.status, 0, restarted.stderr);
  assert.equal(check(dir).report.base, revParseHead(dir));
});
