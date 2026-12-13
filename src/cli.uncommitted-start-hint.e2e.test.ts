// The unreadable project.json hint names the step that unblocks a start while edits are uncommitted.
import { after, test } from "node:test";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";

const CLI = fileURLToPath(new URL("./cli.ts", import.meta.url));
const dirs: string[] = [];
after(() => { for (const dir of dirs) rmSync(dir, { recursive: true, force: true }); });

interface GitOptions { args: string[] }
function git(cwd: string, options: GitOptions) {
  const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
  const result = spawnSync("git", options.args, { cwd, encoding: "utf8", env, timeout: 60_000 });
  assert.equal(result.status, 0, result.stderr);
}

interface SarhadOptions { args: string[]; cwd: string }
function sarhad(options: SarhadOptions) {
  return spawnSync(process.execPath, [CLI, ...options.args], { cwd: options.cwd, encoding: "utf8", timeout: 60_000 });
}

test("the unreadable project.json hint names commit or discard before start", () => {
  const root = mkdtempSync(join(tmpdir(), "sarhad-uncommitted-start-"));
  dirs.push(root);
  git(root, { args: ["init", "-q", "-b", "main"] });
  mkdirSync(join(root, "src"));
  writeFileSync(join(root, ".scopes.yaml"), "src/a.ts: any\n");
  writeFileSync(join(root, "src", "a.ts"), "export const a = 1;\n");
  git(root, { args: ["add", "-A"] });
  git(root, { args: ["commit", "-qm", "init"] });
  assert.equal(sarhad({ args: ["start", root], cwd: root }).status, 0);
  const state = join(root, ".git", "sarhad");
  const base = readFileSync(join(state, "base"), "utf8").trim();
  const cacheName = readdirSync(join(state, "cache")).find((name) => name.startsWith(base));
  assert.ok(cacheName, "a cache directory for the base");
  writeFileSync(join(state, "cache", cacheName, "project.json"), '{"version":1,"pre');
  writeFileSync(join(root, "src", "a.ts"), "export const a = 2;\n");
  const result = sarhad({ args: ["check", root], cwd: root });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /unreadable project\.json/);
  assert.match(result.stderr, /commit or discard/);
  assert.match(result.stderr, /sarhad start/);
});
