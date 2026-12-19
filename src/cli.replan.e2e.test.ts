// `start --replan` through the CLI: the recorded scope files are replaced by the current ones, and check judges by the new plan.
import { after, test } from "node:test";
import { dirname, join } from "node:path";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";

const CLI = fileURLToPath(new URL("./cli.ts", import.meta.url));

const dirs: string[] = [];
after(() => { for (const dir of dirs) rmSync(dir, { recursive: true, force: true }); });

const BASE: Record<string, string> = {
  "tsconfig.json": `{ "compilerOptions": { "strict": true, "target": "es2022", "module": "nodenext", "declaration": true, "skipLibCheck": true }, "include": ["src"] }\n`,
  "src/a.ts": "export const a = 1;\n",
  "src/b.ts": "export const b = 1;\n",
  "README.md": "# notes\n",
};

interface Row { file: string; agents: string[]; creep: boolean }
interface Report { base: string; replans: number; changes: Row[]; warnings: string[] }
interface GitOptions { args: string[] }
interface EditOptions { file: string; before: string; replacement: string }
interface AgentsOfOptions { file: string }

function cli(args: string[]) {
  return spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", timeout: 60_000 });
}

function replan(dir: string) {
  return cli(["start", "--replan", dir]);
}

function git(dir: string, options: GitOptions): void {
  const result = spawnSync("git", options.args, { cwd: dir, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
}

/** A committed repo with the base files and the given files. Not yet started. */
function init(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "sarhad-replan-"));
  dirs.push(dir);
  write(dir, { ...BASE, ...files });
  for (const args of [["init", "-q"], ["config", "user.email", "t@x"], ["config", "user.name", "t"], ["add", "-A"], ["commit", "-qm", "base"]]) git(dir, { args });
  return dir;
}

/** Base repo started once, so a later start has a recorded base. */
function started(files: Record<string, string>): string {
  const dir = init(files);
  assert.equal(cli(["start", dir]).status, 0);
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

function agentsOf(report: Report, options: AgentsOfOptions): string[] {
  const row = report.changes.find((change) => change.file === options.file);
  assert.ok(row, `no row for ${options.file}`);
  return row.agents;
}

test("a plain start after a scope file is removed with edits pending exits 2 and names --replan", () => {
  const dir = started({ ".scopes/a.yaml": "src/a.ts: any\n", ".scopes/fill-cart.yaml": "src/b.ts: any\n" });
  edit(dir, { file: "src/a.ts", before: "= 1", replacement: "= 2" });
  rmSync(join(dir, ".scopes/fill-cart.yaml"));
  const restarted = cli(["start", dir]);
  assert.equal(restarted.status, 2);
  assert.match(restarted.stderr, /or replace the plan with 'sarhad start --replan [^']+'\s*$/);
});

test("start --replan after edits swaps the scope files and check judges by the new plan", () => {
  const dir = started({ ".scopes/a.yaml": "src/a.ts: any\n", ".scopes/fill-cart.yaml": "src/b.ts: any\n", ".scopes/keep.yaml": "docs/**: any\n" });
  edit(dir, { file: "src/b.ts", before: "= 1", replacement: "= 2" });
  rmSync(join(dir, ".scopes/fill-cart.yaml"));
  write(dir, { ".scopes/checkout.yaml": "src/b.ts: any\n", ".scopes/keep.yaml": "docs/**: any\nREADME.md: any\n" });
  const replanned = replan(dir);
  assert.equal(replanned.status, 0, replanned.stderr);
  assert.match(replanned.stdout, /scopes replaced on base [0-9a-f]{12} \(replan 1\): dropped fill-cart; added checkout; changed keep\n/);
  const checked = check(dir);
  assert.deepEqual(agentsOf(checked.report, { file: "src/b.ts" }), ["checkout"]);
  assert.equal(checked.report.replans, 1);
  assert.match(checked.report.warnings[0], /were replaced by 'sarhad start --replan' once/);
});

test("with edits pending, a change claimed under the old plan and by no new scope is CREEP, check exits 1", () => {
  const dir = started({ ".scopes/a.yaml": "src/a.ts: any\n", ".scopes/b.yaml": "src/b.ts: any\n" });
  edit(dir, { file: "src/a.ts", before: "= 1", replacement: "= 2" });
  rmSync(join(dir, ".scopes/a.yaml"));
  const replanned = replan(dir);
  assert.equal(replanned.status, 0, replanned.stderr);
  assert.match(replanned.stdout, /^ {2}src\/a\.ts::.+: a -> CREEP$/m);
  const checked = check(dir);
  assert.equal(checked.status, 1);
  assert.equal(agentsOf(checked.report, { file: "src/a.ts" }).length, 0);
  assert.equal(checked.report.changes.find((change) => change.file === "src/a.ts")?.creep, true);
});

test("a pending change that was CREEP and is claimed by the new plan exits 0 with a replan warning", () => {
  const dir = started({ ".scopes/a.yaml": "src/b.ts: any\n" });
  edit(dir, { file: "src/a.ts", before: "= 1", replacement: "= 2" });
  write(dir, { ".scopes/c.yaml": "src/a.ts: any\n" });
  const replanned = replan(dir);
  assert.equal(replanned.status, 0, replanned.stderr);
  assert.match(replanned.stdout, /^ {2}src\/a\.ts::.+: CREEP -> c$/m);
  const checked = check(dir);
  assert.equal(checked.status, 0);
  assert.equal(checked.report.replans, 1);
  const text = cli(["check", dir]);
  assert.match(text.stdout, /^WARN scopes of base /m);
});

test("a second start --replan with different files counts as replan 2", () => {
  const dir = started({ ".scopes/a.yaml": "src/a.ts: any\n" });
  edit(dir, { file: "src/b.ts", before: "= 1", replacement: "= 2" });
  write(dir, { ".scopes/a.yaml": "src/b.ts: any\n" });
  const first = replan(dir);
  assert.equal(first.status, 0, first.stderr);
  write(dir, { ".scopes/a.yaml": "src/a.ts: any\ndocs/**: any\n" });
  const second = replan(dir);
  assert.equal(second.status, 0, second.stderr);
  assert.match(second.stdout, /\(replan 2\)/);
  const text = cli(["check", dir]);
  assert.match(text.stdout, /^WARN scopes of base .* 2 times/m);
});

test("start --replan with unchanged scope files replaces nothing and keeps the count at 0", () => {
  const dir = started({ ".scopes/a.yaml": "src/a.ts: any\n" });
  edit(dir, { file: "src/b.ts", before: "= 1", replacement: "= 2" });
  const replanned = replan(dir);
  assert.equal(replanned.status, 0, replanned.stderr);
  assert.match(replanned.stdout, /^scopes unchanged since recorded on base [0-9a-f]{12}; nothing replaced$/m);
  const checked = check(dir);
  assert.equal(checked.report.replans, 0);
});

test("start --replan that only adds an agent a plain start accepts prints a layer, not a replacement", () => {
  const dir = started({ ".scopes/a.yaml": "src/a.ts: any\n" });
  edit(dir, { file: "src/b.ts", before: "= 1", replacement: "= 2" });
  write(dir, { ".scopes/d.yaml": "docs/**: any\n" });
  const replanned = replan(dir);
  assert.equal(replanned.status, 0, replanned.stderr);
  assert.match(replanned.stdout, /scopes added to base [0-9a-f]{12}: d/);
  assert.doesNotMatch(replanned.stdout, /scopes replaced/);
  assert.equal(check(dir).report.replans, 0);
});

test("start --replan with every scope file removed exits 2 and replaces nothing", () => {
  const dir = started({ ".scopes/a.yaml": "src/a.ts: any\n" });
  edit(dir, { file: "src/b.ts", before: "= 1", replacement: "= 2" });
  rmSync(join(dir, ".scopes/a.yaml"));
  const replanned = replan(dir);
  assert.equal(replanned.status, 2);
  assert.match(replanned.stderr, /^sarhad: --replan needs scope files in \.scopes\/; nothing replaced$/m);
});

test("start --replan on a clean tree prints the replacement, then the no-shift line, then the base line", () => {
  const dir = started({ ".scopes/a.yaml": "src/a.ts: any\n" });
  write(dir, { ".scopes/a.yaml": "src/a.ts: any\ndocs/**: any\n" });
  const replanned = replan(dir);
  assert.equal(replanned.status, 0, replanned.stderr);
  const replacedAt = replanned.stdout.indexOf("scopes replaced");
  const noShiftAt = replanned.stdout.indexOf("no pending change changes its claim");
  const recordedAt = replanned.stdout.search(/base [0-9a-f]{12} recorded for /);
  assert.ok(replacedAt >= 0 && noShiftAt > replacedAt && recordedAt > noShiftAt, replanned.stdout);
  assert.equal(check(dir).report.replans, 1);
});

test("a plain layer start after a replan keeps the replan count", () => {
  const dir = started({ ".scopes/a.yaml": "src/a.ts: any\n" });
  write(dir, { ".scopes/a.yaml": "src/a.ts: any\ndocs/**: any\n" });
  const replanned = replan(dir);
  assert.equal(replanned.status, 0, replanned.stderr);
  write(dir, { ".scopes/e.yaml": "tsconfig.json: any\n" });
  const layered = cli(["start", dir]);
  assert.equal(layered.status, 0, layered.stderr);
  assert.equal(check(dir).report.replans, 1);
});

test("check --json on a never-replanned base lists replans right after base, at 0", () => {
  const dir = started({ ".scopes/a.yaml": "src/a.ts: any\n" });
  const result = cli(["check", dir, "--json"]);
  const report = JSON.parse(result.stdout);
  assert.equal(Object.keys(report)[0], "base");
  assert.equal(Object.keys(report)[1], "replans");
  assert.equal(report.replans, 0);
});

test("check --replan exits 2 as an unknown option", () => {
  const dir = started({ ".scopes/a.yaml": "src/a.ts: any\n" });
  const result = cli(["check", dir, "--replan"]);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /unknown option "--replan" for check/);
});

// rebase onto a commit that already holds an empty scope record must still carry the base's replan count (R5: max of both).
test("rebase onto a commit with an empty scope record keeps the base's replan count", () => {
  const dir = mkdtempSync(join(tmpdir(), "sarhad-replan-review-"));
  dirs.push(dir);
  mkdirSync(join(dir, "src"));
  write(dir, { "tsconfig.json": `{ "compilerOptions": { "strict": true, "target": "es2022", "module": "nodenext", "skipLibCheck": true }, "include": ["src"] }\n`, "src/a.ts": "export const a = 1;\n" });
  for (const args of [["init", "-q"], ["config", "user.email", "t@x"], ["config", "user.name", "t"], ["add", "-A"], ["commit", "-qm", "base"], ["tag", "B"]]) git(dir, { args });
  write(dir, { "other.txt": "x\n" });
  for (const args of [["add", "-A"], ["commit", "-qm", "up"], ["tag", "U"]]) git(dir, { args });
  // A start at U before any scope file existed leaves U an empty record.
  assert.equal(cli(["start", dir]).status, 0);
  git(dir, { args: ["checkout", "-q", "B"] });
  mkdirSync(join(dir, ".scopes"));
  write(dir, { ".scopes/a.yaml": "src/a.ts: any\n" });
  assert.equal(cli(["start", dir]).status, 0);
  write(dir, { ".scopes/a.yaml": "src/**: any\n" });
  const replanned = replan(dir);
  assert.match(replanned.stdout, /\(replan 1\)/);
  git(dir, { args: ["checkout", "-q", "U"] });
  // other.txt is on master, a local branch with no upstream, so it is CREEP for this check; the test is about replan counts.
  const rebased = cli(["rebase", "U", "--hand-fix", "other.txt", dir]);
  assert.equal(rebased.status, 0, rebased.stderr);
  assert.equal(check(dir).report.replans, 1);
});
