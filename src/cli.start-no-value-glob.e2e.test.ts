// A file named only by a scope glob with no value is outside every scope, so start refuses its uncommitted edit.
import { after, test } from "node:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";

const CLI = fileURLToPath(new URL("./cli.ts", import.meta.url));
const dirs: string[] = [];
after(() => { for (const dir of dirs) rmSync(dir, { recursive: true, force: true }); });

interface GitOptions { args: string[]; cwd: string }
function git(options: GitOptions) {
  const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
  const result = spawnSync("git", options.args, { cwd: options.cwd, encoding: "utf8", env, timeout: 60_000 });
  assert.equal(result.status, 0, result.stderr);
}

interface SarhadOptions { args: string[]; cwd: string }
function sarhad(options: SarhadOptions) {
  return spawnSync(process.execPath, [CLI, ...options.args], { cwd: options.cwd, encoding: "utf8", timeout: 60_000 });
}

/** A repo whose agent scope file is `scopeText`, a base recorded, a later commit, then an uncommitted edit to src/a.ts. */
function repoWithPendingEdit(scopeText: string): string {
  const root = mkdtempSync(join(tmpdir(), "sarhad-no-value-glob-"));
  dirs.push(root);
  git({ args: ["init", "-q", "-b", "main"], cwd: root });
  mkdirSync(join(root, "src"));
  mkdirSync(join(root, ".scopes"));
  writeFileSync(join(root, ".scopes", "alpha.yaml"), scopeText);
  writeFileSync(join(root, "src", "a.ts"), "export const a = 1;\n");
  writeFileSync(join(root, "src", "b.ts"), "export const b = 1;\n");
  git({ args: ["add", "-A"], cwd: root });
  git({ args: ["commit", "-qm", "init"], cwd: root });
  assert.equal(sarhad({ args: ["start", root], cwd: root }).status, 0);
  writeFileSync(join(root, "src", "b.ts"), "export const b = 2;\n");
  git({ args: ["commit", "-qam", "change b"], cwd: root });
  writeFileSync(join(root, "src", "a.ts"), "export const a = 2;\n");
  return root;
}

test("start refuses an uncommitted edit to a file named only by a scope glob with no value", () => {
  const root = repoWithPendingEdit("src/a.ts:\nsrc/b.ts: any\n");
  const result = sarhad({ args: ["start", root], cwd: root });
  assert.equal(result.status, 2, result.stdout + result.stderr);
  assert.match(result.stderr, /uncommitted edits outside every scope: src\/a\.ts/);
});

test("start refuses an uncommitted edit to a file no scope names, as the control", () => {
  const root = repoWithPendingEdit("src/b.ts: any\n");
  const result = sarhad({ args: ["start", root], cwd: root });
  assert.equal(result.status, 2, result.stdout + result.stderr);
  assert.match(result.stderr, /uncommitted edits outside every scope: src\/a\.ts/);
});
