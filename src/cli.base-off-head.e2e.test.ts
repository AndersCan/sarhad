// A recorded base that a rebase has rewritten away must be called out, since check would otherwise report upstream commits as CREEP.
import { after, test } from "node:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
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

/** A committed repo on main with a.ts, b.ts and an agent scope that owns a.ts. */
function initRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), "sarhad-base-off-head-"));
  dirs.push(dir);
  write(dir, { "a.ts": "export const a = 1;\n", "b.ts": "export const b = 1;\n", ".scopes/a.yaml": "a.ts: any\n" });
  git(dir, { args: ["init", "-q"] });
  git(dir, { args: ["symbolic-ref", "HEAD", "refs/heads/main"] });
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

/** Branch feat with an agent commit on a.ts, then `sarhad start` so the recorded base is that commit. */
function startOnFeat(dir: string): string {
  git(dir, { args: ["checkout", "-q", "-b", "feat"] });
  commitFile(dir, { file: "a.ts", text: "export const a = 2;\n" });
  assert.equal(cli(["start", dir]).status, 0);
  return git(dir, { args: ["rev-parse", "HEAD"] });
}

/** Runs `check --json` and parses the report; a status other than 0 or 1 fails the test. */
function checkJson(dir: string): { report: Report; status: number } {
  const result = cli(["check", dir, "--json"]);
  assert.ok(result.status === 0 || result.status === 1, `check exited ${result.status}: ${result.stderr}`);
  return { report: JSON.parse(result.stdout), status: result.status ?? -1 };
}

/** Warnings from a report that mention a base which is not an ancestor of HEAD. */
function notAncestorWarnings(report: Report): string[] {
  return report.warnings.filter((warning) => /not an ancestor/.test(warning));
}

test("after rebase onto main, check warns that the recorded base is off HEAD and that sarhad rebase cannot move it", () => {
  const dir = initRepo();
  const base = startOnFeat(dir);
  git(dir, { args: ["checkout", "-q", "main"] });
  commitFile(dir, { file: "b.ts", text: "export const b = 2;\n" });
  git(dir, { args: ["checkout", "-q", "feat"] });
  git(dir, { args: ["rebase", "-q", "main"] });

  const { report, status } = checkJson(dir);
  assert.equal(status, 1);
  assert.equal(report.exit, 1);
  assert.ok(report.changes.some((change) => change.file === "b.ts" && change.creep), "b.ts upstream change should be CREEP");
  const shortBase = base.slice(0, 12);
  const expected = new RegExp(`^base ${shortBase} is not an ancestor of HEAD .*'sarhad rebase' cannot move a base HEAD does not hold$`);
  assert.ok(report.warnings.some((warning) => expected.test(warning)), `warnings: ${JSON.stringify(report.warnings)}`);

  const text = cli(["check", dir]);
  const line = text.stdout.split("\n").find((candidate) => candidate.startsWith("WARN base "));
  assert.ok(line, `no WARN base line in: ${text.stdout}`);
  assert.match(line, /is not an ancestor of HEAD/);
  assert.match(line, /'sarhad rebase' cannot move/);

  // The warning says sarhad rebase cannot move this base, so the command must refuse here.
  const rebase = cli(["rebase", "main", dir]);
  assert.equal(rebase.status, 2, `rebase output: ${rebase.stdout}${rebase.stderr}`);
  assert.match(`${rebase.stdout}${rebase.stderr}`, /does not hold base/);
});

test("without a rebase, check adds no not-an-ancestor warning", () => {
  const dir = initRepo();
  startOnFeat(dir);
  commitFile(dir, { file: "a.ts", text: "export const a = 3;\n" });

  const { report } = checkJson(dir);
  assert.deepEqual(notAncestorWarnings(report), []);
});

test("start with uncommitted edits and no commits after adds no not-an-ancestor warning", () => {
  const dir = initRepo();
  write(dir, { "a.ts": "export const a = 2;\n" });
  assert.equal(cli(["start", dir]).status, 0);

  const { report } = checkJson(dir);
  assert.deepEqual(notAncestorWarnings(report), []);
});

test("plain start after the recorded base is amended away prints the WARN for the CREEP it drops", () => {
  const dir = initRepo();
  const base = startOnFeat(dir);
  write(dir, { "b.ts": "export const b = 2;\n" });
  git(dir, { args: ["add", "-A"] });
  git(dir, { args: ["commit", "-q", "--amend", "--no-edit"] });
  const amended = git(dir, { args: ["rev-parse", "HEAD"] });
  assert.notEqual(amended, base);

  const { report } = checkJson(dir);
  assert.ok(report.changes.some((change) => change.file === "b.ts" && change.creep), "b.ts change should be CREEP");
  assert.equal(notAncestorWarnings(report).length, 1, `warnings: ${JSON.stringify(report.warnings)}`);

  assert.equal(cli(["start", "--keep-base", dir]).status, 2);

  const start = cli(["start", dir]);
  assert.equal(start.status, 0, `${start.stdout}${start.stderr}`);
  const shortBase = base.slice(0, 12);
  const line = start.stdout.split("\n").find((candidate) => candidate.startsWith("WARN base "));
  assert.ok(line, `no WARN base line in: ${start.stdout}`);
  assert.match(line, new RegExp(`^WARN base ${shortBase} replaced: check no longer reports the .*CREEP`));
  // --keep-base refuses a base that is not an ancestor of HEAD, so the WARN must not suggest it.
  assert.doesNotMatch(line, /--keep-base/);
});
