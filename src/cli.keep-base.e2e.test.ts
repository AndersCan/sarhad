/** End-to-end: `start --keep-base` keeps a recorded base that HEAD moved past, and plain start warns when it replaces one with CREEP changes. */
import { after, test } from "node:test";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";

const CLI = fileURLToPath(new URL("./cli.ts", import.meta.url));

type Row = { file: string; creep: boolean };
type Report = { changes: Row[]; replans?: number; warnings?: string[] };
interface GitOptions { args: string[] }

const dirs: string[] = [];
after(() => { for (const dir of dirs) rmSync(dir, { recursive: true, force: true }); });

/** Runs the CLI with args and returns its result; output stays in memory. */
function cli(args: string[]) {
  return spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", timeout: 60_000 });
}

/** Runs git in dir and returns its trimmed stdout, failing the test if git fails. */
function git(dir: string, options: GitOptions): string {
  const result = spawnSync("git", options.args, { cwd: dir, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

/** Writes files relative to dir, creating directories. */
function write(dir: string, files: Record<string, string>): void {
  for (const file of Object.keys(files)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), files[file]);
  }
}

interface CommitAllOptions { message: string }
interface MoneySourceOptions { zeroBody: string }

/** Stages everything and commits it with the given message. */
function commitAll(dir: string, options: CommitAllOptions): void {
  git(dir, { args: ["add", "-A"] });
  git(dir, { args: ["commit", "-qm", options.message] });
}

/** src/money.ts with add, format and zero as separate blocks; add's body is addBody, zero's is options.zeroBody. */
function moneySource(addBody: string, options: MoneySourceOptions): string {
  return [
    "export function add(a: number, b: number): number {",
    `  return ${addBody};`,
    "}",
    "",
    "export function format(n: number): string {",
    "  return `$${n.toFixed(2)}`;",
    "}",
    "",
    "export function zero(): number {",
    `  return ${options.zeroBody};`,
    "}",
    "",
  ].join("\n");
}

const ADD_EDITED = "a + b + 0";
const ZERO_EDITED = "0 + 0";

/** A repo on main with src/money.ts, src/other.ts and a .gitignore that keeps .scopes/ out of commits. */
function initMoneyRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), "sarhad-keep-base-"));
  dirs.push(dir);
  write(dir, {
    ".gitignore": ".scopes/\n",
    "src/money.ts": moneySource("a + b", { zeroBody: "0" }),
    "src/other.ts": "export const name = 'x';\n",
  });
  git(dir, { args: ["init", "-q"] });
  git(dir, { args: ["symbolic-ref", "HEAD", "refs/heads/main"] });
  git(dir, { args: ["config", "user.email", "t@x"] });
  git(dir, { args: ["config", "user.name", "t"] });
  commitAll(dir, { message: "base" });
  return dir;
}

/** Runs `check --json` and parses the report; a status other than 0 or 1 fails the test. */
function checkJson(dir: string): { report: Report; status: number } {
  const result = cli(["check", dir, "--json"]);
  assert.ok(result.status === 0 || result.status === 1, `check exited ${result.status}: ${result.stderr}`);
  return { report: JSON.parse(result.stdout), status: result.status ?? -1 };
}

/** True when the report has a CREEP row for the zero function. */
function zeroCreep(report: Report): boolean {
  return report.changes.some((row) => row.creep && JSON.stringify(row).includes("zero"));
}

/** Records fill-01 (src/money.ts: add only) as the base, then edits add and zero and commits them. */
function recordAndCommitCreep(dir: string): void {
  write(dir, { ".scopes/fill-01.yaml": "src/money.ts: {edit: [add]}\n" });
  assert.equal(cli(["start", dir]).status, 0);
  write(dir, { "src/money.ts": moneySource(ADD_EDITED, { zeroBody: ZERO_EDITED }) });
  commitAll(dir, { message: "edit add and zero" });
}

test("plain start after a moved HEAD with CREEP changes prints the WARN line before the recorded line, and --keep-base keeps the base", () => {
  const dir = initMoneyRepo();
  recordAndCommitCreep(dir);
  write(dir, { ".scopes/fill-02.yaml": "src/other.ts: {edit: [name]}\n" });
  const plain = cli(["start", dir]);
  assert.equal(plain.status, 0, plain.stderr);
  const lines = plain.stdout.split("\n");
  const warns = lines.filter((line) => /^WARN base/.test(line));
  assert.equal(warns.length, 1, plain.stdout);
  assert.match(warns[0], /^WARN base [0-9a-f]{12} replaced: check no longer reports the 2 changes since it, 1 of them CREEP; 'sarhad start --keep-base .+' keeps the recorded base instead$/);
  const recorded = lines.findIndex((line) => /^base [0-9a-f]{12} recorded/.test(line));
  assert.ok(recorded >= 0, plain.stdout);
  assert.ok(lines.indexOf(warns[0]) < recorded, "WARN line must come before the recorded line");
});

test("no WARN when the commit that moved HEAD had no CREEP change", () => {
  const dir = initMoneyRepo();
  write(dir, { ".scopes/fill-01.yaml": "src/money.ts: {edit: [add]}\n" });
  assert.equal(cli(["start", dir]).status, 0);
  write(dir, { "src/money.ts": moneySource(ADD_EDITED, { zeroBody: "0" }) });
  commitAll(dir, { message: "edit add only" });
  write(dir, { ".scopes/fill-02.yaml": "src/other.ts: {edit: [name]}\n" });
  const result = cli(["start", dir]);
  assert.equal(result.status, 0, result.stderr);
  assert.ok(!result.stdout.includes("WARN base"), result.stdout);
});

test("start --keep-base adds the new scope, keeps the recorded base, and check still reports the CREEP change", () => {
  const dir = initMoneyRepo();
  recordAndCommitCreep(dir);
  write(dir, { ".scopes/fill-02.yaml": "src/other.ts: {edit: [name]}\n" });
  const result = cli(["start", "--keep-base", dir]);
  assert.equal(result.status, 0, result.stderr);
  const added = result.stdout.match(/^scopes added to base ([0-9a-f]{12}): fill-02$/m);
  assert.ok(added, result.stdout);
  assert.match(result.stdout, new RegExp(`^base ${added[1]} kept for .+ \\(HEAD is 1 commit past it\\); run 'sarhad check .+' after the agents' edits$`, "m"));
  const after1 = checkJson(dir);
  assert.equal(after1.status, 1);
  assert.ok(zeroCreep(after1.report), JSON.stringify(after1.report));
});

test("check after start --keep-base prints a plan hint that replans on the kept base", () => {
  const dir = initMoneyRepo();
  recordAndCommitCreep(dir);
  write(dir, { ".scopes/fill-02.yaml": "src/other.ts: {edit: [name]}\n" });
  assert.equal(cli(["start", "--keep-base", dir]).status, 0);
  const result = cli(["check", dir]);
  assert.equal(result.status, 1, result.stdout + result.stderr);
  const hint = result.stdout.split("\n").find((line) => line.endsWith(`then run 'sarhad start --keep-base --replan ${dir}'`));
  assert.ok(hint, result.stdout);
});

test("check on a base HEAD has not moved past hints a plain replan without --keep-base", () => {
  const dir = initMoneyRepo();
  write(dir, { ".scopes/fill-01.yaml": "src/money.ts: {edit: [add]}\n" });
  assert.equal(cli(["start", dir]).status, 0);
  write(dir, { "src/money.ts": moneySource(ADD_EDITED, { zeroBody: ZERO_EDITED }) });
  const result = cli(["check", dir]);
  assert.equal(result.status, 1, result.stdout + result.stderr);
  const hint = result.stdout.split("\n").find((line) => line.endsWith(`then run 'sarhad start --replan ${dir}'`));
  assert.ok(hint, result.stdout);
  assert.ok(!hint.includes("--keep-base"), hint);
});

test("start --keep-base with nothing new reports scopes unchanged", () => {
  const dir = initMoneyRepo();
  recordAndCommitCreep(dir);
  const result = cli(["start", "--keep-base", dir]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^scopes unchanged since recorded on base [0-9a-f]{12}; nothing added$/m);
});

test("start --keep-base refuses a new top-level scope that matches a changed file", () => {
  const dir = initMoneyRepo();
  recordAndCommitCreep(dir);
  write(dir, { ".scopes/fill-03.yaml": "src/money.ts: {edit: [zero]}\n" });
  const result = cli(["start", "--keep-base", dir]);
  assert.equal(result.status, 2, result.stdout);
  assert.match(
    result.stderr,
    /^sarhad: scopes differ from the plan recorded on base [0-9a-f]{12}: fill-03 \(matches changed file src\/money\.ts\); undo or narrow those scope changes, then run 'sarhad start --keep-base .+' again, or replace the plan with 'sarhad start --keep-base --replan .+'$/m,
  );
});

/** Records a.yaml (src/**: any, a container) and its leaf a.x (src/other.ts) as the base, then edits add and zero and commits them. */
function recordGlobAndCommitCreep(dir: string): void {
  write(dir, { ".scopes/a.yaml": "src/**: any\n", ".scopes/a.x.yaml": "src/other.ts: {edit: [name]}\n" });
  assert.equal(cli(["start", dir]).status, 0);
  write(dir, { "src/money.ts": moneySource(ADD_EDITED, { zeroBody: ZERO_EDITED }) });
  commitAll(dir, { message: "edit add and zero" });
}

test("start --keep-base refuses a child scope that claims CREEP symbols and leaves the record unchanged", () => {
  const dir = initMoneyRepo();
  recordGlobAndCommitCreep(dir);
  write(dir, { ".scopes/a.y.yaml": "src/money.ts: any\n" });
  const result = cli(["start", "--keep-base", dir]);
  assert.equal(result.status, 2, result.stdout);
  assert.ok(
    result.stderr.includes("a.y (claims src/money.ts::add, which the recorded scopes leave CREEP)"),
    result.stderr,
  );
  const after1 = checkJson(dir);
  assert.ok(zeroCreep(after1.report), JSON.stringify(after1.report));
});

test("start --keep-base --replan replaces the plan on the base and counts one replan", () => {
  const dir = initMoneyRepo();
  recordGlobAndCommitCreep(dir);
  write(dir, { ".scopes/a.y.yaml": "src/money.ts: any\n" });
  const result = cli(["start", "--keep-base", "--replan", dir]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /scopes replaced on base [0-9a-f]{12} \(replan 1\)/);
  const after1 = checkJson(dir);
  assert.equal(after1.report.replans, 1, JSON.stringify(after1.report));
});

test("plain start with pending edits and a CREEP-claiming child scope exits 2 on unmoved HEAD", () => {
  const dir = initMoneyRepo();
  write(dir, { ".scopes/a.yaml": "src/**: any\n", ".scopes/a.x.yaml": "src/other.ts: {edit: [name]}\n" });
  assert.equal(cli(["start", dir]).status, 0);
  write(dir, { "src/money.ts": moneySource("a + b", { zeroBody: ZERO_EDITED }) });
  write(dir, { ".scopes/a.y.yaml": "src/money.ts: any\n" });
  const result = cli(["start", dir]);
  assert.equal(result.status, 2, result.stdout);
  assert.ok(
    result.stderr.includes("a.y (claims src/money.ts::zero, which the recorded scopes leave CREEP)"),
    result.stderr,
  );
});

test("start --keep-base without a recorded base exits 2", () => {
  const dir = initMoneyRepo();
  const result = cli(["start", "--keep-base", dir]);
  assert.equal(result.status, 2, result.stdout);
  assert.match(result.stderr, /^sarhad: --keep-base needs a recorded base; run 'sarhad start .+' first$/m);
});

test("start --keep-base exits 2 when the recorded base is not an ancestor of HEAD", () => {
  const dir = initMoneyRepo();
  const rev1 = git(dir, { args: ["rev-parse", "HEAD"] });
  write(dir, { ".scopes/fill-01.yaml": "src/money.ts: {edit: [add]}\n" });
  write(dir, { "src/other.ts": "export const name = 'y';\n" });
  commitAll(dir, { message: "b2" });
  assert.equal(cli(["start", dir]).status, 0);
  git(dir, { args: ["reset", "-q", "--hard", rev1] });
  write(dir, { "src/other.ts": "export const name = 'z';\n" });
  commitAll(dir, { message: "b3" });
  const result = cli(["start", "--keep-base", dir]);
  assert.equal(result.status, 2, result.stdout);
  assert.match(
    result.stderr,
    /recorded base [0-9a-f]{12} is not an ancestor of HEAD, so --keep-base cannot keep it; run 'sarhad start .+' to record a new base/,
  );
});

test("check rejects --keep-base as an unknown option", () => {
  const dir = initMoneyRepo();
  const result = cli(["check", "--keep-base", dir]);
  assert.equal(result.status, 2, result.stdout);
  assert.ok(result.stderr.includes('unknown option "--keep-base" for check'), result.stderr);
});

/** The one cache folder of the recorded base. */
function cacheDirOf(dir: string): string {
  const cache = join(dir, ".git", "sarhad", "cache");
  const entries = readdirSync(cache);
  assert.equal(entries.length, 1, entries.join(", "));
  return join(cache, entries[0]);
}

test("the WARN does not suggest --keep-base for a base whose record --keep-base refuses as unusable", () => {
  const dir = initMoneyRepo();
  write(dir, { ".scopes/f.yaml": "src/money.ts: {edit: [add]}\n" });
  assert.equal(cli(["start", dir]).status, 0);
  write(dir, { "src/money.ts": moneySource("a + b", { zeroBody: "7" }) });
  commitAll(dir, { message: "edit zero" });
  // A base whose scopes.json is gone, as after a QUERY_REVISION bump moves the cache folder.
  rmSync(join(cacheDirOf(dir), "scopes.json"));
  const kept = cli(["start", "--keep-base", dir]);
  assert.equal(kept.status, 2, kept.stdout);
  assert.match(kept.stderr, /has no usable record, so --keep-base cannot keep it/);
  const plain = cli(["start", dir]);
  assert.equal(plain.status, 0, plain.stderr);
  const warn = plain.stdout.split("\n").find((line) => line.startsWith("WARN base"));
  assert.ok(warn === undefined || !warn.includes("--keep-base"), `WARN suggests a command that exits 2: ${warn}`);
});

test("no WARN when nothing structural changed since the replaced base, even if its scopes do not read", () => {
  const dir = initMoneyRepo();
  write(dir, { ".scopes/f.yaml": "src/money.ts: {edit: [add]}\n" });
  assert.equal(cli(["start", dir]).status, 0);
  writeFileSync(join(cacheDirOf(dir), "scopes.json"), JSON.stringify({ version: 1, files: { "f.yaml": "src/money.ts: {edit: [add" }, replans: 0 }));
  write(dir, { "src/money.ts": moneySource("a + b", { zeroBody: " 0" }) });
  commitAll(dir, { message: "whitespace only" });
  const plain = cli(["start", dir]);
  assert.equal(plain.status, 0, plain.stderr);
  assert.ok(!plain.stdout.includes("WARN base"), plain.stdout);
});

test("docs: start --keep-base refuses a child inside its parent after the parent's work was committed", () => {
  const dir = initMoneyRepo();
  write(dir, { ".scopes/a.yaml": "src/**: any\n" });
  assert.equal(cli(["start", dir]).status, 0);
  write(dir, { "src/money.ts": moneySource("a + b", { zeroBody: "7" }) });
  commitAll(dir, { message: "a's gated work" });
  // A child inside its parent, after the parent's committed work: the docs say it is refused, leaving src/money.ts unclaimed.
  write(dir, { ".scopes/a.b.yaml": "src/new/**: any\n" });
  const kept = cli(["start", "--keep-base", dir]);
  assert.equal(kept.status, 2, kept.stdout);
  assert.match(kept.stderr, /a\.b \(leaves src\/money\.ts unclaimed\)/);
});
