import { after, test } from "node:test";
import { dirname, join } from "node:path";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";

const CLI = fileURLToPath(new URL("./cli.ts", import.meta.url));
const dirs: string[] = [];
after(() => { for (const dir of dirs) rmSync(dir, { recursive: true, force: true }); });

interface GitOptions { cwd: string }
function runGit(args: string[], options: GitOptions) {
  const result = spawnSync("git", args, { cwd: options.cwd, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
}

interface WriteOptions { file: string; text: string }
function writeIn(dir: string, options: WriteOptions) {
  mkdirSync(dirname(join(dir, options.file)), { recursive: true });
  writeFileSync(join(dir, options.file), options.text);
}

interface StartedOptions { files: Record<string, string>; scopes: Record<string, string> }
/** A repo with the given files and scope files, committed and started. */
function startedRepo(options: StartedOptions): string {
  const dir = mkdtempSync(join(tmpdir(), "sarhad-moves-"));
  dirs.push(dir);
  for (const [file, text] of Object.entries(options.files)) writeIn(dir, { file, text });
  for (const [file, text] of Object.entries(options.scopes)) writeIn(dir, { file: `.scopes/${file}`, text });
  for (const args of [["init", "-q"], ["config", "user.email", "t@x"], ["config", "user.name", "t"], ["add", "-A"], ["commit", "-qm", "base"]]) runGit(args, { cwd: dir });
  const start = spawnSync(process.execPath, [CLI, "start", dir], { encoding: "utf8", timeout: 60_000 });
  assert.equal(start.status, 0, start.stderr);
  return dir;
}

function checkJson(dir: string) {
  const result = spawnSync(process.execPath, [CLI, "check", dir, "--json"], { encoding: "utf8", timeout: 60_000 });
  const report = JSON.parse(result.stdout);
  return { code: result.status, report };
}

const FUNCTION_SOURCE = "export function a() {\n  const x = 1;\n  return x;\n}\n";
const TOP_LEVEL_SOURCE = "import { a } from \"./a.ts\";\nconsole.log(1);\n";

test("an edited entity moved into a claimed file is CREEP for its old path", () => {
  const dir = startedRepo({ files: { "src/other.ts": FUNCTION_SOURCE }, scopes: { "g.yaml": "src/mine.ts: any\n" } });
  runGit(["mv", "src/other.ts", "src/mine.ts"], { cwd: dir });
  writeIn(dir, { file: "src/mine.ts", text: FUNCTION_SOURCE.replace("= 1", "= 9") });
  const { code, report } = checkJson(dir);
  assert.equal(code, 1);
  assert.ok(report.changes.some((c: { file: string; path: string; creep: boolean }) => c.file === "src/mine.ts" && c.path === "a" && c.creep));
});

test("a file of top-level statements moved into a claimed file is CREEP for its old path", () => {
  const dir = startedRepo({ files: { "src/other.ts": TOP_LEVEL_SOURCE }, scopes: { "g.yaml": "src/mine.ts: any\n" } });
  runGit(["mv", "src/other.ts", "src/mine.ts"], { cwd: dir });
  const { code, report } = checkJson(dir);
  assert.equal(code, 1);
  assert.ok(report.changes.some((c: { path: string; creep: boolean }) => c.path === "<top-level>" && c.creep));
});

test("a file of top-level statements moved within scope is clean", () => {
  const dir = startedRepo({ files: { "src/other.ts": TOP_LEVEL_SOURCE }, scopes: { "g.yaml": "src/**: any\n" } });
  runGit(["mv", "src/other.ts", "src/mine.ts"], { cwd: dir });
  assert.equal(checkJson(dir).code, 0);
});

test("a rename pairs with the delete in its own file, so each agent is judged on its own change", () => {
  const dir = startedRepo({
    files: { "src/a.ts": "export const gone = 1;\nexport const keep = 2;\n", "src/b.ts": "export const old = 1;\n" },
    scopes: { "a.yaml": "src/a.ts:\n  edit: [gone]\n", "b.yaml": "src/b.ts:\n  edit: [old, renamed]\n" },
  });
  writeIn(dir, { file: "src/a.ts", text: "export const keep = 2;\n" });
  writeIn(dir, { file: "src/b.ts", text: "export const renamed = 1;\n" });
  assert.equal(checkJson(dir).code, 0);
});
