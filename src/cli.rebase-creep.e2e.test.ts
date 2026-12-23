/** End-to-end: `sarhad rebase HEAD` refuses every CREEP of the branch's own commits, in claimed files too, and leaves out what other branches brought in. */
import { after, test } from "node:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";

const CLI = fileURLToPath(new URL("./cli.ts", import.meta.url));
const dirs: string[] = [];
after(() => { for (const dir of dirs) rmSync(dir, { recursive: true, force: true }); });

interface RunOptions { args: string[] }

function sarhad(dir: string, options: RunOptions) {
  return spawnSync(process.execPath, [CLI, ...options.args, dir], { encoding: "utf8", timeout: 60_000 });
}

function git(dir: string, options: RunOptions): string {
  const result = spawnSync("git", options.args, { cwd: dir, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

interface Values { a?: number; b?: number; c?: number }

function moduleOf(values: Values): string {
  const { a: first = 1, b: second = 1, c: third = 1 } = values;
  return `export const a = ${first};\n\nexport const b = ${second};\n\nexport const c = ${third};\n`;
}

interface CommitOptions { file: string; text: string }

function commit(dir: string, options: CommitOptions): void {
  writeFileSync(join(dir, options.file), options.text);
  git(dir, { args: ["add", options.file] });
  git(dir, { args: ["commit", "-qm", options.file] });
}

const START = moduleOf({});
const EDIT_A = { "alpha.yaml": "src/m.ts: { edit: [a] }\n" };

/** src/m.ts with a, b and c, and src/other.ts, committed on main; started on branch feat with `scopes`. */
function startedRepo(scopes: Record<string, string> = EDIT_A): string {
  const dir = mkdtempSync(join(tmpdir(), "sarhad-rebase-creep-"));
  dirs.push(dir);
  mkdirSync(join(dir, "src"));
  mkdirSync(join(dir, ".scopes"));
  git(dir, { args: ["init", "-q", "-b", "main"] });
  git(dir, { args: ["config", "user.email", "t@x"] });
  git(dir, { args: ["config", "user.name", "t"] });
  writeFileSync(join(dir, "src/m.ts"), moduleOf({}));
  for (const [name, text] of Object.entries(scopes)) writeFileSync(join(dir, ".scopes", name), text);
  commit(dir, { file: "src/other.ts", text: "export const other = 1;\n" });
  git(dir, { args: ["add", "-A"] });
  git(dir, { args: ["commit", "-qm", "base"] });
  git(dir, { args: ["switch", "-qc", "feat"] });
  const started = sarhad(dir, { args: ["start"] });
  assert.equal(started.status, 0, started.stderr);
  return dir;
}

function baseOf(dir: string): string {
  return readFileSync(join(dir, ".git/sarhad/base"), "utf8").trim();
}

/** Commits on main while feat stays checked out before and after. */
function commitOnMain(dir: string, options: CommitOptions): void {
  git(dir, { args: ["switch", "-q", "main"] });
  commit(dir, options);
  git(dir, { args: ["switch", "-q", "feat"] });
}

interface RefusesOptions { lines: string[] }

/** `rebase HEAD` exits 2, moves nothing and lists exactly these lines. */
function assertRefuses(dir: string, options: RefusesOptions): string {
  const base = baseOf(dir);
  const refused = sarhad(dir, { args: ["rebase", "HEAD"] });
  assert.equal(refused.status, 2, refused.stdout);
  assert.deepEqual(refused.stderr.split("\n").filter((line) => line.startsWith("  ")), options.lines.map((line) => `  ${line}`));
  assert.equal(baseOf(dir), base);
  return refused.stderr;
}

interface MovesOptions { onto: string }

function assertMoves(dir: string, options: MovesOptions): string {
  const moved = sarhad(dir, { args: ["rebase", options.onto] });
  assert.equal(moved.status, 0, moved.stderr);
  assert.equal(baseOf(dir), git(dir, { args: ["rev-parse", options.onto] }));
  return moved.stdout;
}

const B_REFUSED = "src/m.ts::b (b not in alpha's edit list)";

test("a committed CREEP in a claimed file stops rebase HEAD, and check still reports it", () => {
  const dir = startedRepo();
  commit(dir, { file: "src/m.ts", text: moduleOf({ b: 2 }) });
  const message = assertRefuses(dir, { lines: [B_REFUSED] });
  assert.match(message, /over 1 change no scope allows.*\n.*\n.*nothing moved.*--keep-base --replan/);
  assert.equal(sarhad(dir, { args: ["check"] }).status, 1);
});

test("in-scope commits move the base, with a CREEP edit still uncommitted", () => {
  const dir = startedRepo();
  commit(dir, { file: "src/m.ts", text: moduleOf({ a: 2 }) });
  writeFileSync(join(dir, "src/m.ts"), moduleOf({ a: 2, b: 2 }));
  assertMoves(dir, { onto: "HEAD" });
  assert.equal(sarhad(dir, { args: ["check"] }).status, 1);
});

test("a CREEP that a later commit reverted does not stop rebase HEAD, in a claimed file or an unclaimed one", () => {
  const dir = startedRepo();
  commit(dir, { file: "src/m.ts", text: moduleOf({ b: 2 }) });
  commit(dir, { file: "src/other.ts", text: "export const other = 2;\n" });
  commit(dir, { file: "src/m.ts", text: moduleOf({}) });
  assertRefuses(dir, { lines: ["src/other.ts"] });
  commit(dir, { file: "src/other.ts", text: "export const other = 1;\n" });
  assertMoves(dir, { onto: "HEAD" });
});

test("a commit that only reformats a file no scope claims does not stop rebase HEAD, as check ignores it", () => {
  const dir = startedRepo();
  commit(dir, { file: "src/other.ts", text: "export const other  =  1;\n" });
  assert.equal(sarhad(dir, { args: ["check"] }).status, 0);
  assertMoves(dir, { onto: "HEAD" });
});

test("both ways the message names work: widen the scope and replan, or start to accept", () => {
  const widened = startedRepo();
  commit(widened, { file: "src/m.ts", text: moduleOf({ b: 2 }) });
  commit(widened, { file: ".scopes/alpha.yaml", text: "src/m.ts: { edit: [a, b] }\n" });
  assert.equal(sarhad(widened, { args: ["start", "--keep-base", "--replan"] }).status, 0);
  assertMoves(widened, { onto: "HEAD" });
  const accepted = startedRepo();
  commit(accepted, { file: "src/m.ts", text: moduleOf({ b: 2 }) });
  assert.match(sarhad(accepted, { args: ["start"] }).stdout, /1 of them CREEP/);
  assert.equal(sarhad(accepted, { args: ["check"] }).status, 0);
});

test("main merged in: rebase HEAD says to rebase onto main first, and then only own changes count", () => {
  const dir = startedRepo();
  commit(dir, { file: "src/m.ts", text: moduleOf({ a: 2 }) });
  commitOnMain(dir, { file: "src/m.ts", text: moduleOf({ c: 2 }) });
  git(dir, { args: ["merge", "-q", "-m", "merge", "main"] });
  const message = assertRefuses(dir, { lines: ["src/m.ts::c (c not in alpha's edit list)"] });
  assert.match(message, /1 commit since base [0-9a-f]{12} also on main: run 'sarhad rebase main' first/);
  assert.doesNotMatch(assertMoves(dir, { onto: "main" }), /WARN/);
  assertMoves(dir, { onto: "HEAD" });
});

test("an own CREEP beside main's commits is named alone once the base is on main", () => {
  const dir = startedRepo();
  commit(dir, { file: "src/m.ts", text: moduleOf({ b: 2 }) });
  commitOnMain(dir, { file: "src/m.ts", text: `${START}\nexport const d = 1;\n` });
  git(dir, { args: ["merge", "-q", "-m", "merge", "main"] });
  assertMoves(dir, { onto: "main" });
  assertRefuses(dir, { lines: [B_REFUSED] });
});

test("a branch fast-forwarded to main can move its base there, as check's hint says", () => {
  const dir = startedRepo();
  commitOnMain(dir, { file: "src/other.ts", text: "export const other = 2;\n" });
  git(dir, { args: ["merge", "-q", "--ff-only", "main"] });
  assert.match(sarhad(dir, { args: ["check"] }).stdout, /run 'sarhad rebase main'/);
  assertMoves(dir, { onto: "main" });
});

test("commits the upstream of the ref named holds are left out, an own CREEP on top is not", () => {
  const dir = startedRepo();
  git(dir, { args: ["remote", "add", "origin", "."] });
  git(dir, { args: ["config", "branch.main.remote", "origin"] });
  git(dir, { args: ["config", "branch.main.merge", "refs/heads/main"] });
  commit(dir, { file: "src/m.ts", text: moduleOf({ c: 2 }) });
  git(dir, { args: ["update-ref", "refs/remotes/origin/main", "HEAD"] });
  commit(dir, { file: "src/m.ts", text: moduleOf({ b: 2, c: 2 }) });
  git(dir, { args: ["branch", "-f", "main", "HEAD"] });
  const refused = sarhad(dir, { args: ["rebase", "main"] });
  assert.equal(refused.status, 2, refused.stdout);
  assert.match(refused.stderr, /src\/m\.ts::b/);
  assert.doesNotMatch(refused.stderr, /src\/m\.ts::c/);
});

test("OVERLAP without CREEP does not stop rebase HEAD", () => {
  const dir = startedRepo({ ...EDIT_A, "beta.yaml": "src/m.ts: { edit: [a, b] }\n" });
  commit(dir, { file: "src/m.ts", text: moduleOf({ a: 2 }) });
  assert.match(sarhad(dir, { args: ["check"] }).stdout, /OVERLAP/);
  assertMoves(dir, { onto: "HEAD" });
});

test("on a base with layers, a layer's scope allows its changes and a container's does not", () => {
  const dir = startedRepo({ "alpha.yaml": "src/m.ts: { edit: [a, b] }\n" });
  writeFileSync(join(dir, ".scopes/alpha.one.yaml"), "src/m.ts: { edit: [a] }\n");
  writeFileSync(join(dir, ".scopes/beta.yaml"), "src/other.ts: any\n");
  const layered = sarhad(dir, { args: ["start"] });
  assert.equal(layered.status, 0, layered.stderr);
  commit(dir, { file: "src/other.ts", text: "export const other = 2;\n" });
  commit(dir, { file: "src/m.ts", text: moduleOf({ a: 2, b: 2 }) });
  assertRefuses(dir, { lines: ["src/m.ts::b (b not in alpha.one's edit list)"] });
  commit(dir, { file: "src/m.ts", text: moduleOf({ a: 2 }) });
  assertMoves(dir, { onto: "HEAD" });
});

test("rebase onto an older own commit moves the base and warns about its CREEP; a commit another branch holds gives no warning", () => {
  const dir = startedRepo();
  commit(dir, { file: "src/m.ts", text: moduleOf({ b: 2 }) });
  commit(dir, { file: "src/m.ts", text: moduleOf({ a: 2, b: 2 }) });
  assert.match(assertMoves(dir, { onto: "HEAD~1" }), /WARN base [0-9a-f]{12} replaced: check no longer reports the 1 CREEP change since it: src\/m\.ts::b\n/);
  const other = startedRepo();
  commit(other, { file: "src/m.ts", text: moduleOf({ b: 2 }) });
  git(other, { args: ["branch", "kept"] });
  commit(other, { file: "src/m.ts", text: moduleOf({ a: 2, b: 2 }) });
  assert.doesNotMatch(assertMoves(other, { onto: "HEAD~1" }), /WARN/);
});
