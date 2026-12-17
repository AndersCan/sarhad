// A WARN for a mention in a non-ASCII file names the file by its plain path, not git's quoted form.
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

test("the signature WARN names a non-ASCII mention file by its plain path", () => {
  const root = mkdtempSync(join(tmpdir(), "sarhad-non-ascii-warn-"));
  dirs.push(root);
  git(root, { args: ["init", "-q", "-b", "main"] });
  mkdirSync(join(root, "src"));
  writeFileSync(join(root, "src", "a.ts"), "export function foo(a: number) { return a; }\n");
  git(root, { args: ["add", "-A"] });
  git(root, { args: ["commit", "-qm", "init"] });
  assert.equal(sarhad({ args: ["start", root], cwd: root }).status, 0);
  writeFileSync(join(root, "café.md"), "call foo here\n");
  writeFileSync(join(root, "src", "a.ts"), "export function foo(a: string) { return a; }\n");
  const result = sarhad({ args: ["check", root], cwd: join(root, "src") });
  const warn = result.stdout.split("\n").find((line) => line.startsWith("WARN foo sig changed"));
  assert.equal(warn, "WARN foo sig changed; mentioned outside every scope in café.md:1");
});
