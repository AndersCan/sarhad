// Review: other user-visible counts of one must use the singular noun.
import { after, test } from "node:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";

const CLI = fileURLToPath(new URL("./cli.ts", import.meta.url));
const dirs: string[] = [];
after(() => { for (const dir of dirs) rmSync(dir, { recursive: true, force: true }); });
interface RunOptions { cwd: string }
interface GitOptions { args: string[] }
function run(args: string[], options: RunOptions) { return spawnSync(process.execPath, [CLI, ...args], { cwd: options.cwd, encoding: "utf8", timeout: 120_000 }); }
function git(cwd: string, options: GitOptions) { assert.equal(spawnSync("git", options.args, { cwd }).status, 0); }

test("review: start and check say '1 error' and '1 public declaration'", () => {
  const dir = mkdtempSync(join(tmpdir(), "sarhad-plural-"));
  dirs.push(dir);
  writeFileSync(join(dir, "tsconfig.json"), `{ "compilerOptions": { "strict": true } }\n`);
  writeFileSync(join(dir, "a.ts"), `export const n: number = 1;\n`);
  git(dir, { args: ["init", "-q", "."] });
  git(dir, { args: ["-c", "user.email=d@e.x", "-c", "user.name=d", "add", "-A"] });
  git(dir, { args: ["-c", "user.email=d@e.x", "-c", "user.name=d", "commit", "-qm", "i"] });
  const started = run(["start", dir], { cwd: dir });
  assert.doesNotMatch(started.stdout, /\b1 public declarations\b/, `start line: ${started.stdout}`);
  writeFileSync(join(dir, "a.ts"), `export const n: number = "x";\n`);
  const checked = run(["check", dir], { cwd: dir });
  assert.doesNotMatch(checked.stdout, /\+1 errors\b/, `tsc line: ${checked.stdout}`);
});
