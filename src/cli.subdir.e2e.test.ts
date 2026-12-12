// `start` and `check` given a subdirectory of the repo: the base and the changes cover the whole work tree.
import { after, test } from "node:test";
import { dirname, join } from "node:path";
import { git as gitIn, stateDir } from "./git.ts";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";

const CLI = fileURLToPath(new URL("./cli.ts", import.meta.url));

type Report = { changes: { file: string }[]; exit: number };
interface CliOptions { cwd?: string }
interface CheckOptions { cwd: string }

const dirs: string[] = [];
after(() => { for (const dir of dirs) rmSync(dir, { recursive: true, force: true }); });

/** Runs the CLI, from options.cwd when given; output stays in memory. */
function cli(args: string[], options: CliOptions = {}) {
  return spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", timeout: 60_000, cwd: options.cwd });
}

/** Writes files relative to dir, creating directories. */
function write(dir: string, files: Record<string, string>): void {
  for (const file of Object.keys(files)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), files[file]);
  }
}

/** A committed git repo with the given files, not yet started. */
function repoWith(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "sarhad-subdir-"));
  dirs.push(dir);
  write(dir, files);
  for (const args of [["init", "-q"], ["config", "user.email", "t@x"], ["config", "user.name", "t"], ["add", "-A"], ["commit", "-qm", "base"]]) {
    const result = spawnSync("git", args, { cwd: dir, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
  }
  return dir;
}

/** Runs `check --json` from options.cwd and returns the parsed report, failing on a crash. */
function check(args: string[], options: CheckOptions): Report {
  const result = cli(["check", ...args, "--json"], options);
  assert.doesNotMatch(result.stderr, /ENOENT/);
  assert.ok(result.status === 0 || result.status === 1, `check exited ${result.status}: ${result.stderr}`);
  return JSON.parse(result.stdout);
}

test("sarhad#38: start from a subdirectory snapshots the whole work tree, so a root edit is in the base", () => {
  const dir = repoWith({ "a.ts": "export const a = 1\n", "sub/b.ts": "export const b = 1\n" });
  write(dir, { "a.ts": "export const a = 2\n" });
  assert.equal(cli(["start", join(dir, "sub")]).status, 0);
  const base = readFileSync(join(stateDir(dir), "base"), "utf8").trim();
  assert.notEqual(base, gitIn(dir, ["rev-parse", "HEAD"]), "base is HEAD: the root edit was not snapshotted");
  assert.equal(gitIn(dir, ["show", `${base}:a.ts`]), "export const a = 2");
  const report = check(["."], { cwd: dir });
  assert.ok(!report.changes.some((c) => c.file === "a.ts"), `changes: ${JSON.stringify(report.changes.map((c) => c.file))}`);
});

test("sarhad#20: check from a subdirectory lists edits to root files, as a root run does", () => {
  const dir = repoWith({ "README.md": "# notes\n", "pkg/app/a.ts": "export const a = 1\n" });
  const sub = join(dir, "pkg", "app");
  assert.equal(cli(["start", sub]).status, 0);
  write(dir, { "README.md": "# notes 2\n" });
  write(sub, { "a.ts": "export const a = 2\n" });
  const files = check(["."], { cwd: sub }).changes.map((c) => c.file);
  assert.ok(files.includes("README.md"), `from pkg/app: ${JSON.stringify(files)}`);
  assert.ok(files.includes("pkg/app/a.ts"), `from pkg/app: ${JSON.stringify(files)}`);
});
