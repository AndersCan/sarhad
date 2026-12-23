/** End-to-end: a planner commits its own hand edit mid-run, then sarhad rebase HEAD keeps the agents' uncommitted edits checked against their scopes. */
import { after, test } from "node:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";

const CLI = fileURLToPath(new URL("./cli.ts", import.meta.url));

type Row = { file: string; path: string; creep: boolean; suspect?: string };
type Report = { changes: Row[]; exit: number };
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

/** A committed repo: src/money.ts, src/other.ts, and fill-01 (untracked) scoped to add in money.ts. */
function initRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), "sarhad-coordinator-edit-"));
  dirs.push(dir);
  write(dir, {
    "src/money.ts": "export function add(a: number, b: number): number { return a + b; }\nexport function zero(): number { return 0; }\n",
    "src/other.ts": 'export function name(): string { return "x"; }\n',
    "src/hand.ts": "export const hand = 1;\n",
  });
  git(dir, { args: ["init", "-q"] });
  git(dir, { args: ["config", "user.email", "t@x"] });
  git(dir, { args: ["config", "user.name", "t"] });
  git(dir, { args: ["add", "-A"] });
  git(dir, { args: ["commit", "-qm", "base"] });
  write(dir, { ".scopes/fill-01.yaml": "src/money.ts: {edit: [add]}\n" });
  return dir;
}

/** Parses the JSON check report; the shape is trusted because the CLI writes it. */
function report(stdout: string): Report {
  const parsed: Report = JSON.parse(stdout);
  return parsed;
}

test("a planner commit of its own paths, then rebase HEAD, leaves the planner's change clean while the agent edits stay checked", () => {
  const dir = initRepo();
  assert.equal(cli(["start", dir]).status, 0);

  write(dir, { "src/money.ts": "export function add(a: number, b: number): number { return b + a; }\nexport function zero(): number { return 0; }\n" });
  write(dir, { "src/other.ts": 'export function name(): string { return "y"; }\n' });

  const before = cli(["check", dir, "--json"]);
  assert.equal(before.status, 1, before.stdout + before.stderr);
  const beforeReport = report(before.stdout);
  const creep = beforeReport.changes.find((r) => r.file === "src/other.ts" && r.path === "name");
  assert.ok(creep, before.stdout);
  assert.equal(creep.creep, true);
  assert.equal("suspect" in creep, false);

  git(dir, { args: ["add", "src/other.ts"] });
  git(dir, { args: ["commit", "-qm", "planner: fix name"] });
  // rebase HEAD refuses an unclaimed planner commit; claiming the path and replanning moves the base.
  assert.equal(cli(["rebase", "HEAD", dir]).status, 2);
  write(dir, { ".scopes/planner-01.yaml": "src/other.ts: {edit: [name]}\n" });
  // Replan refuses while edits are pending past a moved HEAD: stash the agent's edit around it, then restore it for the check.
  git(dir, { args: ["stash", "push", "-q", "--", "src/money.ts"] });
  const replanned = cli(["start", dir, "--replan"]);
  assert.equal(replanned.status, 0, replanned.stderr);
  git(dir, { args: ["stash", "pop", "-q"] });

  const after1 = cli(["check", dir, "--json"]);
  assert.equal(after1.status, 0, after1.stdout + after1.stderr);
  const afterReport = report(after1.stdout);
  assert.equal(afterReport.changes.length, 1, after1.stdout);
  assert.equal(afterReport.changes[0].file, "src/money.ts");
  assert.equal(afterReport.changes[0].path, "add");
  assert.equal(afterReport.changes[0].creep, false);
  // git() trims stdout, so the porcelain leading space of " M" may be gone: accept both.
  assert.match(git(dir, { args: ["status", "--porcelain"] }), /^ ?M src\/money\.ts$/m);

  write(dir, { "src/money.ts": "export function add(a: number, b: number): number { return b + a; }\nexport function zero(): number { return 1; }\n" });
  const stray = cli(["check", dir, "--json"]);
  assert.equal(stray.status, 1, stray.stdout + stray.stderr);
  const strayRow = report(stray.stdout).changes.find((r) => r.file === "src/money.ts" && r.path === "zero");
  assert.ok(strayRow, stray.stdout);
  assert.equal(strayRow.creep, true);
  assert.equal(strayRow.suspect, "fill-01");
});

test("rebase HEAD refuses when start ran with uncommitted edits in the base", () => {
  const dir = initRepo();
  write(dir, { "src/money.ts": "export function add(a: number, b: number): number { return b + a; }\nexport function zero(): number { return 0; }\n" });
  assert.equal(cli(["start", dir]).status, 0);

  write(dir, { "src/other.ts": 'export function name(): string { return "y"; }\n' });
  git(dir, { args: ["add", "src/other.ts"] });
  git(dir, { args: ["commit", "-qm", "planner: fix name"] });

  const refused = cli(["rebase", "HEAD", dir]);
  assert.equal(refused.status, 2, refused.stdout + refused.stderr);
  assert.match(refused.stderr, /holds edits that were not committed when start ran/);
  assert.equal(readFileSync(join(dir, "src", "money.ts"), "utf8").includes("b + a"), true);
});

interface CommitOptions { file: string; text: string; message: string }

/** Overwrites one file and commits it on the checked-out branch, as an agent or planner would. */
function commit(dir: string, options: CommitOptions): void {
  write(dir, { [options.file]: options.text });
  git(dir, { args: ["add", options.file] });
  git(dir, { args: ["commit", "-qm", options.message] });
}

test("rebase HEAD refuses when an agent's committed CREEP would be absorbed, naming the path", () => {
  const dir = initRepo();
  assert.equal(cli(["start", dir]).status, 0);
  commit(dir, { file: "src/other.ts", text: 'export function name(): string { return "y"; }\n', message: "agent: rename" });
  commit(dir, { file: "src/hand.ts", text: "export const hand = 2;\n", message: "planner: hand fix" });

  const refused = cli(["rebase", "HEAD", dir]);
  assert.equal(refused.status, 2, refused.stdout + refused.stderr);
  assert.match(refused.stderr, /2 paths no scope claims/);
  assert.match(refused.stderr, /^ {2}src\/other\.ts$/m);
  assert.match(refused.stderr, /^ {2}src\/hand\.ts$/m);
  assert.match(refused.stderr, /add each path to the agent's scope in \.scopes\/ and run 'sarhad start .* --replan'/);
  assert.match(refused.stderr, /nothing moved/);
  assert.equal(refused.stdout, "");
});

test("rebase HEAD refuses an unclaimed commit that another remote branch holds", () => {
  const dir = initRepo();
  assert.equal(cli(["start", dir]).status, 0);
  commit(dir, { file: "src/other.ts", text: "export const b = 2;\n", message: "agent: creep" });
  git(dir, { args: ["update-ref", "refs/remotes/origin/other-branch", "HEAD"] });

  const refused = cli(["rebase", "HEAD", dir]);
  assert.equal(refused.status, 2, refused.stdout + refused.stderr);
  assert.match(refused.stderr, /^ {2}src\/other\.ts$/m);
  assert.equal(refused.stdout, "");
});

test("rebase main moves the base over commits main holds, and rebase HEAD refuses the same path", () => {
  const dir = initRepo();
  git(dir, { args: ["branch", "-M", "main"] });
  git(dir, { args: ["switch", "-qc", "work"] });
  assert.equal(cli(["start", dir]).status, 0);
  commit(dir, { file: "src/hand.ts", text: "export const hand = 3;\n", message: "work: hand" });
  git(dir, { args: ["switch", "-q", "main"] });
  commit(dir, { file: "docs/readme.md", text: "upstream\n", message: "upstream: docs" });
  git(dir, { args: ["switch", "-q", "work"] });
  git(dir, { args: ["rebase", "-q", "main"] });

  const rebased = cli(["rebase", "main", dir]);
  assert.equal(rebased.status, 0, rebased.stdout + rebased.stderr);
  assert.match(rebased.stdout, /base moved [0-9a-f]{12} -> [0-9a-f]{12} \(1 commit brought in\)/);

  // The same unscoped path committed on the current branch is CREEP: only rebase HEAD checks the branch's own commits.
  commit(dir, { file: "docs/readme.md", text: "work\n", message: "work: docs" });
  const refused = cli(["rebase", "HEAD", dir]);
  assert.equal(refused.status, 2, refused.stdout + refused.stderr);
  assert.match(refused.stderr, /^ {2}docs\/readme\.md$/m);
});

test("rebase HEAD refuses when an agent branch's CREEP was merged into the planner's branch, naming the path", () => {
  const dir = initRepo();
  git(dir, { args: ["branch", "-M", "main"] });
  git(dir, { args: ["switch", "-qc", "feat"] });
  assert.equal(cli(["start", dir]).status, 0);
  git(dir, { args: ["switch", "-qc", "agent-x"] });
  commit(dir, { file: "src/other.ts", text: 'export function name(): string { return "y"; }\n', message: "agent: rename" });
  git(dir, { args: ["switch", "-q", "feat"] });
  git(dir, { args: ["merge", "-q", "agent-x"] });

  const refused = cli(["rebase", "HEAD", dir]);
  assert.equal(refused.status, 2, refused.stdout + refused.stderr);
  assert.match(refused.stderr, /^ {2}src\/other\.ts$/m);
  assert.equal(refused.stdout, "");
});

test("rebase HEAD refuses a rename of an unclaimed file into a claimed path, naming the old path", () => {
  const dir = initRepo();
  assert.equal(cli(["start", dir]).status, 0);
  git(dir, { args: ["rm", "-q", "src/money.ts"] });
  git(dir, { args: ["commit", "-qm", "planner: drop money"] });
  git(dir, { args: ["mv", "src/other.ts", "src/money.ts"] });
  git(dir, { args: ["commit", "-qm", "agent: move name"] });

  const refused = cli(["rebase", "HEAD", dir]);
  assert.equal(refused.status, 2, refused.stdout + refused.stderr);
  assert.match(refused.stderr, /^ {2}src\/other\.ts$/m);
  assert.doesNotMatch(refused.stderr, /^ {2}src\/money\.ts$/m);
  // The first commit also deleted a function of the claimed file that the scope does not name.
  assert.match(refused.stderr, /^ {2}src\/money\.ts::zero \(zero not in fill-01's edit list\)$/m);
});
