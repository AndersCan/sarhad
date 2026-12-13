// `start` with an unreadable recorded base: the refusal is one sarhad line, as `check` prints it.
import { after, test } from "node:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";

const CLI = fileURLToPath(new URL("./cli.ts", import.meta.url));
const dirs: string[] = [];
after(() => { for (const dir of dirs) rmSync(dir, { recursive: true, force: true }); });

interface RunOptions { args: string[]; cwd: string }
function run(cmd: string, options: RunOptions) {
  return spawnSync(cmd, options.args, { cwd: options.cwd, encoding: "utf8", timeout: 60_000, env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } });
}

interface SarhadOptions { args: string[]; cwd?: string }
function sarhad(options: SarhadOptions) {
  return spawnSync(process.execPath, [CLI, ...options.args], { encoding: "utf8", cwd: options.cwd, timeout: 60_000 });
}

test("start refuses an unreadable recorded base with one sarhad line, exit 2", () => {
  const repo = mkdtempSync(join(tmpdir(), "sarhad-unreadable-base-"));
  dirs.push(repo);
  run("git", { args: ["init", "-q"], cwd: repo });
  writeFileSync(join(repo, "a.ts"), "export const a = 1\n");
  run("git", { args: ["add", "a.ts"], cwd: repo });
  run("git", { args: ["commit", "-qm", "init"], cwd: repo });
  assert.equal(sarhad({ args: ["start", repo] }).status, 0);
  writeFileSync(join(repo, "a.ts"), "export const a = 2\n");
  const stateDir = run("git", { args: ["-C", repo, "rev-parse", "--absolute-git-dir"], cwd: repo }).stdout.trim();
  writeFileSync(join(stateDir, "sarhad", "base"), "0123456789abcdef0123456789abcdef01234567\n");
  const failed = sarhad({ args: ["start", repo] });
  assert.equal(failed.status, 2);
  assert.equal(failed.stderr.trimEnd().split("\n").length, 1);
  assert.match(failed.stderr, /^sarhad: recorded base 0123456789ab cannot be read; /);
});
