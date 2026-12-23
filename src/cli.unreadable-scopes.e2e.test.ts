// A base whose recorded scopes.json is damaged: check and rebase say so and name the way out.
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
function git(cwd: string, options: GitOptions): void {
  const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
  const result = spawnSync("git", options.args, { cwd, encoding: "utf8", env, timeout: 60_000 });
  assert.equal(result.status, 0, result.stderr);
}

interface SarhadOptions { args: string[] }
function sarhad(cwd: string, options: SarhadOptions) {
  return spawnSync(process.execPath, [CLI, ...options.args], { cwd, encoding: "utf8", timeout: 60_000 });
}

interface DamagedOptions { record: string }
/** A repo with one commit since `start`, whose recorded scopes.json then holds `options.record`. */
function damaged(options: DamagedOptions): string {
  const root = mkdtempSync(join(tmpdir(), "sarhad-unreadable-scopes-"));
  dirs.push(root);
  mkdirSync(join(root, ".scopes"));
  writeFileSync(join(root, ".scopes", "m.yaml"), "a.ts: any\n");
  writeFileSync(join(root, "a.ts"), "export const a = 1;\n");
  git(root, { args: ["init", "-q", "-b", "main"] });
  git(root, { args: ["add", "-A"] });
  git(root, { args: ["commit", "-qm", "init"] });
  assert.equal(sarhad(root, { args: ["start", root] }).status, 0);
  const state = join(root, ".git", "sarhad");
  const base = readFileSync(join(state, "base"), "utf8").trim();
  const cacheName = readdirSync(join(state, "cache")).find((name) => name.startsWith(base));
  assert.ok(cacheName, "a cache directory for the base");
  writeFileSync(join(state, "cache", cacheName, "scopes.json"), options.record);
  writeFileSync(join(root, "a.ts"), "export const a = 2;\n");
  git(root, { args: ["commit", "-qam", "edit"] });
  return root;
}

for (const record of ["", "null", "{}", '{"files":["a"]}', '{"files":{"m.yaml":1}}', '{"files":{"m.y']) {
  test(`check and rebase name an unreadable scopes.json that holds ${JSON.stringify(record)}`, () => {
    const root = damaged({ record });
    for (const args of [["check", root], ["rebase", "HEAD", root]]) {
      const result = sarhad(root, { args });
      assert.equal(result.status, 2);
      assert.match(result.stderr, /^sarhad: base [0-9a-f]{12} has an unreadable scopes\.json; commit or discard any uncommitted edits, then run 'sarhad start .*' again\n$/);
    }
  });
}

test("start, as the message says, records the scopes again", () => {
  const root = damaged({ record: "" });
  assert.equal(sarhad(root, { args: ["start", root] }).status, 0);
  const checked = sarhad(root, { args: ["check", root] });
  assert.equal(checked.status, 0, checked.stderr);
});
