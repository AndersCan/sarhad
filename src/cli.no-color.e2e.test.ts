// Review: NO_COLOR (non-empty) must win over FORCE_COLOR in text output (no-color.org).
import { after, test } from "node:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";

const CLI = fileURLToPath(new URL("./cli.ts", import.meta.url));
const ESC = "\u001b[";
const dirs: string[] = [];
after(() => { for (const dir of dirs) rmSync(dir, { recursive: true, force: true }); });
interface RunOptions { cwd: string; env: NodeJS.ProcessEnv }
interface GitOptions { args: string[] }
function run(args: string[], options: RunOptions) { return spawnSync(process.execPath, [CLI, ...args], { cwd: options.cwd, env: options.env, encoding: "utf8", timeout: 120_000 }); }
function git(cwd: string, options: GitOptions) { assert.equal(spawnSync("git", options.args, { cwd }).status, 0); }
function repo(scopes: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "sarhad-no-color-"));
  dirs.push(dir);
  writeFileSync(join(dir, "a.ts"), `export const n = 1;\n`);
  mkdirSync(join(dir, ".scopes"));
  for (const [name, body] of Object.entries(scopes)) writeFileSync(join(dir, ".scopes", name), body);
  git(dir, { args: ["init", "-q", "."] });
  git(dir, { args: ["-c", "user.email=d@e.x", "-c", "user.name=d", "add", "-A"] });
  git(dir, { args: ["-c", "user.email=d@e.x", "-c", "user.name=d", "commit", "-qm", "i"] });
  return dir;
}
const bothSet: NodeJS.ProcessEnv = { ...process.env, NO_COLOR: "1", FORCE_COLOR: "1" };

test("no-color: scopes with NO_COLOR=1 and FORCE_COLOR=1 prints no ANSI escapes", () => {
  const dir = repo({ "a.yaml": "a.ts: any\n", "b.yaml": "a.ts: any\n" });
  const scoped = run(["scopes", dir], { cwd: dir, env: bothSet });
  assert.ok(scoped.stdout.includes("ERROR"), `expected an ERROR line so output is coloured by default: ${scoped.stdout}`);
  assert.ok(!scoped.stdout.includes(ESC), `stdout: ${JSON.stringify(scoped.stdout)}`);
});

test("no-color: check with NO_COLOR=1 and FORCE_COLOR=1 prints no ANSI escapes", () => {
  const dir = repo({ "a.yaml": "a.ts: any\n" });
  const started = run(["start", dir], { cwd: dir, env: bothSet });
  assert.equal(started.status, 0, `start: ${started.stdout}${started.stderr}`);
  writeFileSync(join(dir, "a.ts"), `export const n = 2;\n`);
  const checked = run(["check", dir], { cwd: dir, env: bothSet });
  assert.ok(checked.stdout.includes("a.ts"), `check stdout: ${checked.stdout}`);
  assert.ok(!checked.stdout.includes(ESC), `stdout: ${JSON.stringify(checked.stdout)}`);
});

test("no-color guard: FORCE_COLOR=1 alone still colours scopes output", () => {
  const dir = repo({ "a.yaml": "a.ts: any\n", "b.yaml": "a.ts: any\n" });
  const env: NodeJS.ProcessEnv = { ...process.env, FORCE_COLOR: "1" };
  delete env.NO_COLOR;
  const scoped = run(["scopes", dir], { cwd: dir, env });
  assert.ok(scoped.stdout.includes(ESC), `stdout: ${JSON.stringify(scoped.stdout)}`);
});

test("no-color: a signature warning keeps mention lines with color.grep=always and prints no ANSI escapes", () => {
  const dir = repo({ "a.yaml": "a.ts: any\n" });
  writeFileSync(join(dir, "a.ts"), `export function total(n: number) { return n; }\n`);
  writeFileSync(join(dir, "b.ts"), `import { total } from "./a.ts";\nexport const x = total(1);\n`);
  git(dir, { args: ["-c", "user.email=d@e.x", "-c", "user.name=d", "add", "-A"] });
  git(dir, { args: ["-c", "user.email=d@e.x", "-c", "user.name=d", "commit", "-qm", "sig"] });
  git(dir, { args: ["config", "color.grep", "always"] });
  const started = run(["start", dir], { cwd: dir, env: bothSet });
  assert.equal(started.status, 0, `start: ${started.stdout}${started.stderr}`);
  writeFileSync(join(dir, "a.ts"), `export function total(n: number, m: number) { return n + m; }\n`);
  const checked = run(["check", dir], { cwd: dir, env: bothSet });
  assert.ok(checked.stdout.includes("b.ts:1,2"), `check stdout: ${JSON.stringify(checked.stdout)}`);
  assert.ok(!checked.stdout.includes(ESC), `stdout: ${JSON.stringify(checked.stdout)}`);
});
