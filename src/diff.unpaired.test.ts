import { after, test } from "node:test";
import { dirname, join } from "node:path";
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { diffChanges } from "./diff.ts";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";

const CLI = fileURLToPath(new URL("./cli.ts", import.meta.url));
const dirs: string[] = [];
after(() => { for (const dir of dirs) rmSync(dir, { recursive: true, force: true }); });

test("sarhad#137: a created comment-only file with no git pairing is one added whole-file row", async () => {
  const changes = await diffChanges([{ file: "lib/note.ts", before: null, after: "// zzz\n// different\n" }]);
  assert.equal(changes.length, 1);
  assert.equal(changes[0].type, "added");
  assert.equal(changes[0].path, "<file>");
  assert.equal(changes[0].file, "lib/note.ts");
});

test("sarhad#137: a deleted comment-only file is one deleted whole-file row", async () => {
  const changes = await diffChanges([{ file: "src/note.ts", before: "// a\n// b\n", after: null }]);
  assert.equal(changes.length, 1);
  assert.equal(changes[0].type, "deleted");
  assert.equal(changes[0].path, "<file>");
  assert.equal(changes[0].file, "src/note.ts");
});

test("sarhad#137: a git-paired comment-only file with no before text stays no row", async () => {
  const changes = await diffChanges([{ file: "lib/note.ts", oldFile: "src/note.ts", before: null, after: "// a note\n" }]);
  assert.deepEqual(changes, []);
});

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

function checkJson(dir: string) {
  const result = spawnSync(process.execPath, [CLI, "check", dir, "--json"], { encoding: "utf8", timeout: 60_000 });
  const report = JSON.parse(result.stdout);
  return { code: result.status, report };
}

/** A repo with one claimed code file and one comment-only file, started. Git sees a heavy-edit move as delete plus add. */
function startedRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), "sarhad-unpaired-"));
  dirs.push(dir);
  writeIn(dir, { file: "tsconfig.json", text: `{ "compilerOptions": { "strict": true, "target": "es2022", "module": "nodenext", "declaration": true, "skipLibCheck": true }, "include": ["src", "lib"] }\n` });
  writeIn(dir, { file: "README.md", text: "# notes\n" });
  writeIn(dir, { file: ".scopes/g.yaml", text: "src/**: any\n" });
  writeIn(dir, { file: "src/keep.ts", text: "export const keep = 1;\n" });
  writeIn(dir, { file: "src/note.ts", text: "// one\n// two\n// three\n// four\n// five\n" });
  for (const args of [["init", "-q"], ["config", "user.email", "t@x"], ["config", "user.name", "t"], ["add", "-A"], ["commit", "-qm", "base"]]) runGit(args, { cwd: dir });
  const start = spawnSync(process.execPath, [CLI, "start", dir], { encoding: "utf8", timeout: 60_000 });
  assert.equal(start.status, 0, start.stderr);
  return dir;
}

test("sarhad#137: a comment-only file moved out of scope with a heavy edit is CREEP, not clean", () => {
  const dir = startedRepo();
  mkdirSync(join(dir, "lib"));
  renameSync(join(dir, "src/note.ts"), join(dir, "lib/note.ts"));
  writeIn(dir, { file: "lib/note.ts", text: "// zzz\n// different\n// nothing shared\n" });
  const { code, report } = checkJson(dir);
  assert.equal(code, 1);
  assert.ok(report.changes.some((c: { file: string; path: string; type: string; creep: boolean }) => c.file === "lib/note.ts" && c.path === "<file>" && c.type === "added" && c.creep));
});

test("sarhad#137: the same comment-only file created inside scope is not CREEP", () => {
  const dir = startedRepo();
  renameSync(join(dir, "src/note.ts"), join(dir, "src/other.ts"));
  writeIn(dir, { file: "src/other.ts", text: "// zzz\n// different\n// nothing shared\n" });
  const { report } = checkJson(dir);
  assert.equal(report.changes.some((c: { file: string; creep: boolean }) => c.file === "src/other.ts" && c.creep), false);
});
