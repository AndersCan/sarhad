// `check` after a scope file is renamed with its text unchanged: the plan hint names the scope file the agent is in now, not the one `start` recorded.
import { after, test } from "node:test";
import { dirname, join } from "node:path";
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";

const CLI = fileURLToPath(new URL("./cli.ts", import.meta.url));

const TSCONFIG = `{"compilerOptions":{"strict":true,"noEmit":true}}\n`;
const GITIGNORE = ".scopes/\n";
const SCOPE = "src/a.ts:\n  edit: [a]\n";
const A_V1 = "export function a(): number {\n  return 1;\n}\n\nexport function b(): number {\n  return 2;\n}\n";
const A_CREEP = "export function a(): number {\n  return 1;\n}\n\nexport function b(): number {\n  return 3;\n}\n";

interface Hint { file: string; agent: string; scopeFile: string }
interface Report { planHints: Hint[] }
interface GitOptions { args: string[] }
interface CheckOptions { json: boolean }

const dirs: string[] = [];
after(() => { for (const dir of dirs) rmSync(dir, { recursive: true, force: true }); });

/** Runs the CLI with args and returns its result; output stays in memory. */
function cli(args: string[]) {
  return spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", timeout: 60_000 });
}

/** Runs git in dir and fails the test if git fails. */
function git(dir: string, options: GitOptions): void {
  const result = spawnSync("git", options.args, { cwd: dir, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
}

/** Writes files relative to dir, creating directories. */
function write(dir: string, files: Record<string, string>): void {
  for (const file of Object.keys(files)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), files[file]);
  }
}

/** `check <dir>`, with `--json` when options.json is set. Check exits 0 or 1 by design. */
function check(dir: string, options: CheckOptions) {
  return cli(["check", dir, ...(options.json ? ["--json"] : [])]);
}

/** A committed repo with src/a.ts and the scope .scopes/x.yaml (ignored by git), then `sarhad start`. */
function started(): string {
  const dir = mkdtempSync(join(tmpdir(), "sarhad-plan-hint-rename-"));
  dirs.push(dir);
  write(dir, { "tsconfig.json": TSCONFIG, ".gitignore": GITIGNORE, "src/a.ts": A_V1 });
  for (const args of [["init", "-q"], ["config", "user.email", "t@x"], ["config", "user.name", "t"], ["add", "-A"], ["commit", "-qm", "base"]]) git(dir, { args });
  write(dir, { ".scopes/x.yaml": SCOPE });
  const result = cli(["start", dir]);
  assert.equal(result.status, 0, result.stderr);
  return dir;
}

test("after .scopes/x.yaml is renamed to x.yml with the same text, the plan hint names x.yml", () => {
  const dir = started();
  write(dir, { "src/a.ts": A_CREEP });
  renameSync(join(dir, ".scopes/x.yaml"), join(dir, ".scopes/x.yml"));
  const json = check(dir, { json: true });
  assert.equal(json.status, 1, json.stderr);
  const report: Report = JSON.parse(json.stdout);
  assert.equal(report.planHints.length, 1, json.stdout);
  assert.equal(report.planHints[0].scopeFile, "x.yml");
  const text = check(dir, { json: false });
  assert.equal(text.status, 1, text.stderr);
  assert.match(text.stdout, /\.scopes\/x\.yml/);
  assert.doesNotMatch(text.stdout, /\.scopes\/x\.yaml/);
});

test("control: without a rename, the plan hint names x.yaml", () => {
  const dir = started();
  write(dir, { "src/a.ts": A_CREEP });
  const json = check(dir, { json: true });
  assert.equal(json.status, 1, json.stderr);
  const report: Report = JSON.parse(json.stdout);
  assert.equal(report.planHints.length, 1, json.stdout);
  assert.equal(report.planHints[0].scopeFile, "x.yaml");
  const text = check(dir, { json: false });
  assert.equal(text.status, 1, text.stderr);
  assert.match(text.stdout, /\.scopes\/x\.yaml/);
});
