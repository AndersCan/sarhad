/** End-to-end: check hints when the recorded base is an ancestor of the branch's upstream (main), so sarhad rebase main fixes it. */
import { after, test } from "node:test";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";

const CLI = fileURLToPath(new URL("./cli.ts", import.meta.url));

type Change = { file: string; creep: boolean };
type Report = { changes: Change[]; warnings: string[]; exit: number };
interface GitOptions { args: string[] }
interface CommitFileOptions { file: string; text: string }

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

/** A committed repo on branch (default main) with a.ts, b.ts and an agent scope that owns a.ts. */
function initRepo(branch = "main"): string {
  const dir = mkdtempSync(join(tmpdir(), "sarhad-upstream-hint-"));
  dirs.push(dir);
  write(dir, { "a.ts": "export const a = 1;\n", "b.ts": "export const b = 1;\n", ".scopes/a.yaml": "a.ts: any\n" });
  git(dir, { args: ["init", "-q"] });
  git(dir, { args: ["symbolic-ref", "HEAD", `refs/heads/${branch}`] });
  git(dir, { args: ["config", "user.email", "t@x"] });
  git(dir, { args: ["config", "user.name", "t"] });
  git(dir, { args: ["add", "-A"] });
  git(dir, { args: ["commit", "-qm", "base"] });
  return dir;
}

/** Overwrites one file and commits it on the current branch. */
function commitFile(dir: string, options: CommitFileOptions): void {
  write(dir, { [options.file]: options.text });
  git(dir, { args: ["add", "-A"] });
  git(dir, { args: ["commit", "-qm", `edit ${options.file}`] });
}

/** Runs `check --json` and parses the report; a status other than 0 or 1 fails the test. */
function checkJson(dir: string): { report: Report; status: number } {
  const result = cli(["check", dir, "--json"]);
  assert.ok(result.status === 0 || result.status === 1, `check exited ${result.status}: ${result.stderr}`);
  return { report: JSON.parse(result.stdout), status: result.status ?? -1 };
}

/** Warnings from a report that carry the upstream-hint text. */
function alsoOnWarnings(report: Report): string[] {
  return report.warnings.filter((warning) => /also on/.test(warning));
}

test("commits on main that the branch lacks after rebase produce the also-on hint, cleared by sarhad rebase main", () => {
  const dir = initRepo();
  git(dir, { args: ["checkout", "-q", "-b", "feat"] });
  assert.equal(cli(["start", dir]).status, 0);
  commitFile(dir, { file: "a.ts", text: "export const a = 2;\n" });
  git(dir, { args: ["checkout", "-q", "main"] });
  commitFile(dir, { file: "b.ts", text: "export const b = 2;\n" });
  git(dir, { args: ["checkout", "-q", "feat"] });
  git(dir, { args: ["rebase", "-q", "main"] });

  const { report, status } = checkJson(dir);
  assert.equal(status, 1);
  assert.equal(report.exit, 1);
  assert.ok(report.changes.some((change) => change.file === "b.ts" && change.creep), "b.ts upstream change should be CREEP");
  const hint = /^1 commit since base [0-9a-f]{12} is also on main; if you rebased or merged it in, run 'sarhad rebase main'$/;
  assert.ok(report.warnings.some((warning) => hint.test(warning)), `warnings: ${JSON.stringify(report.warnings)}`);

  const rebase = cli(["rebase", "main", dir]);
  assert.equal(rebase.status, 0, `rebase output: ${rebase.stdout}${rebase.stderr}`);
  assert.match(rebase.stdout, /\(1 commit brought in\)/);

  const rechecked = checkJson(dir);
  assert.deepEqual(alsoOnWarnings(rechecked.report), []);
});

test("two commits on main that the branch lacks after rebase produce the plural also-on hint", () => {
  const dir = initRepo();
  git(dir, { args: ["checkout", "-q", "-b", "feat"] });
  assert.equal(cli(["start", dir]).status, 0);
  commitFile(dir, { file: "a.ts", text: "export const a = 2;\n" });
  git(dir, { args: ["checkout", "-q", "main"] });
  commitFile(dir, { file: "b.ts", text: "export const b = 2;\n" });
  commitFile(dir, { file: "b.ts", text: "export const b = 3;\n" });
  git(dir, { args: ["checkout", "-q", "feat"] });
  git(dir, { args: ["rebase", "-q", "main"] });

  const { report, status } = checkJson(dir);
  assert.equal(status, 1);
  assert.equal(report.exit, 1);
  const hint = /^2 commits since base [0-9a-f]{12} are also on main; if you rebased or merged it in, run 'sarhad rebase main'$/;
  assert.ok(report.warnings.some((warning) => hint.test(warning)), `warnings: ${JSON.stringify(report.warnings)}`);

  const rebase = cli(["rebase", "main", dir]);
  assert.equal(rebase.status, 0, `rebase output: ${rebase.stdout}${rebase.stderr}`);
  assert.match(rebase.stdout, /\(2 commits brought in\)/);
});

test("with no upstream and no main or master, check adds no also-on hint", () => {
  const dir = initRepo("trunk");
  git(dir, { args: ["checkout", "-q", "-b", "feat"] });
  assert.equal(cli(["start", dir]).status, 0);
  commitFile(dir, { file: "a.ts", text: "export const a = 2;\n" });
  git(dir, { args: ["checkout", "-q", "trunk"] });
  commitFile(dir, { file: "b.ts", text: "export const b = 2;\n" });
  git(dir, { args: ["checkout", "-q", "feat"] });
  git(dir, { args: ["rebase", "-q", "trunk"] });

  const { report } = checkJson(dir);
  assert.deepEqual(alsoOnWarnings(report), []);
});

test("when the base is the merge-base with main, check adds no also-on hint", () => {
  const dir = initRepo();
  git(dir, { args: ["checkout", "-q", "-b", "feat"] });
  assert.equal(cli(["start", dir]).status, 0);
  commitFile(dir, { file: "a.ts", text: "export const a = 2;\n" });

  const { report } = checkJson(dir);
  assert.deepEqual(alsoOnWarnings(report), []);
});

test("on a detached HEAD, check exits 0 or 1 and does not crash", () => {
  const dir = initRepo();
  git(dir, { args: ["checkout", "-q", "-b", "feat"] });
  assert.equal(cli(["start", dir]).status, 0);
  commitFile(dir, { file: "a.ts", text: "export const a = 2;\n" });
  git(dir, { args: ["checkout", "-q", "--detach"] });

  const result = cli(["check", dir]);
  assert.ok(result.status === 0 || result.status === 1, `check exited ${result.status}: ${result.stderr}`);
});

/** Adds a bare origin to dir, pushes main, and points origin/HEAD at main; returns the remote path. */
function withOrigin(dir: string): string {
  const remote = mkdtempSync(join(tmpdir(), "sarhad-upstream-remote-"));
  dirs.push(remote);
  git(remote, { args: ["init", "-q", "--bare"] });
  git(dir, { args: ["remote", "add", "origin", remote] });
  git(dir, { args: ["push", "-q", "-u", "origin", "main"] });
  git(dir, { args: ["remote", "set-head", "origin", "main"] });
  return remote;
}

test("feat tracking origin/feat, agent commits pushed, main unmoved: no also-on hint", () => {
  const dir = initRepo();
  withOrigin(dir);
  git(dir, { args: ["checkout", "-q", "-b", "feat"] });
  git(dir, { args: ["push", "-q", "-u", "origin", "feat"] });
  assert.equal(cli(["start", dir]).status, 0);
  commitFile(dir, { file: "a.ts", text: "export const a = 2;\n" });
  git(dir, { args: ["push", "-q", "origin", "feat"] });

  const { report } = checkJson(dir);
  assert.deepEqual(alsoOnWarnings(report), []);
});

test("feat rebased onto origin/main after main was pushed: hint names origin/main", () => {
  const dir = initRepo();
  withOrigin(dir);
  git(dir, { args: ["checkout", "-q", "-b", "feat"] });
  git(dir, { args: ["push", "-q", "-u", "origin", "feat"] });
  assert.equal(cli(["start", dir]).status, 0);
  commitFile(dir, { file: "a.ts", text: "export const a = 2;\n" });
  git(dir, { args: ["push", "-q", "origin", "feat"] });
  git(dir, { args: ["checkout", "-q", "main"] });
  commitFile(dir, { file: "b.ts", text: "export const b = 2;\n" });
  git(dir, { args: ["push", "-q", "origin", "main"] });
  git(dir, { args: ["checkout", "-q", "feat"] });
  git(dir, { args: ["rebase", "-q", "main"] });

  const { report } = checkJson(dir);
  const hint = /^1 commit since base [0-9a-f]{12} is also on origin\/main; if you rebased or merged it in, run 'sarhad rebase origin\/main'$/;
  assert.ok(report.warnings.some((warning) => hint.test(warning)), `warnings: ${JSON.stringify(report.warnings)}`);
});

test("work on main tracking origin/main, committed and pushed: no also-on hint", () => {
  const dir = initRepo();
  withOrigin(dir);
  assert.equal(cli(["start", dir]).status, 0);
  commitFile(dir, { file: "a.ts", text: "export const a = 2;\n" });
  git(dir, { args: ["push", "-q", "origin", "main"] });

  const { report } = checkJson(dir);
  assert.deepEqual(alsoOnWarnings(report), []);
});

test("feat tracking origin/main, main moved and rebased onto: hint names origin/main", () => {
  const dir = initRepo();
  withOrigin(dir);
  git(dir, { args: ["checkout", "-q", "-b", "feat"] });
  git(dir, { args: ["branch", "-u", "origin/main"] });
  assert.equal(cli(["start", dir]).status, 0);
  commitFile(dir, { file: "a.ts", text: "export const a = 2;\n" });
  git(dir, { args: ["checkout", "-q", "main"] });
  commitFile(dir, { file: "b.ts", text: "export const b = 2;\n" });
  git(dir, { args: ["push", "-q", "origin", "main"] });
  git(dir, { args: ["checkout", "-q", "feat"] });
  git(dir, { args: ["rebase", "-q", "main"] });

  const { report } = checkJson(dir);
  const hint = /^1 commit since base [0-9a-f]{12} is also on origin\/main; if you rebased or merged it in, run 'sarhad rebase origin\/main'$/;
  assert.ok(report.warnings.some((warning) => hint.test(warning)), `warnings: ${JSON.stringify(report.warnings)}`);
});

test("a branch that check saw at HEAD, then fast-forwarded into main, gets no also-on hint", () => {
  const dir = initRepo();
  git(dir, { args: ["checkout", "-q", "-b", "feat"] });
  assert.equal(cli(["start", dir]).status, 0);
  commitFile(dir, { file: "a.ts", text: "export const a = 2;\n" });
  checkJson(dir);
  git(dir, { args: ["checkout", "-q", "main"] });
  git(dir, { args: ["merge", "-q", "--ff-only", "feat"] });
  git(dir, { args: ["checkout", "-q", "feat"] });

  const { report } = checkJson(dir);
  assert.deepEqual(alsoOnWarnings(report), []);
});

test("an unwritable seen record does not make check fail", () => {
  const dir = initRepo();
  git(dir, { args: ["checkout", "-q", "-b", "feat"] });
  assert.equal(cli(["start", dir]).status, 0);
  // A directory where seen.json goes makes its rename fail; check must still succeed.
  const cache = join(git(dir, { args: ["rev-parse", "--absolute-git-dir"] }), "sarhad", "cache");
  const [entry] = readdirSync(cache);
  mkdirSync(join(cache, entry, "seen.json"));

  const { status } = checkJson(dir);
  assert.equal(status, 0);
});

test("main gets a commit the branch did not make, after check saw the branch: the also-on hint still fires", () => {
  const dir = initRepo();
  git(dir, { args: ["checkout", "-q", "-b", "feat"] });
  assert.equal(cli(["start", dir]).status, 0);
  commitFile(dir, { file: "a.ts", text: "export const a = 2;\n" });
  checkJson(dir);
  git(dir, { args: ["checkout", "-q", "main"] });
  commitFile(dir, { file: "b.ts", text: "export const b = 2;\n" });
  git(dir, { args: ["checkout", "-q", "feat"] });
  git(dir, { args: ["rebase", "-q", "main"] });

  const { report } = checkJson(dir);
  const hint = /^1 commit since base [0-9a-f]{12} is also on main; if you rebased or merged it in, run 'sarhad rebase main'$/;
  assert.ok(report.warnings.some((warning) => hint.test(warning)), `warnings: ${JSON.stringify(report.warnings)}`);
});
