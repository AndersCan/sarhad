// Nested scopes through the CLI: `scopes` reports the name tree, and `check` lets a container claim nothing.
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

const BASE: Record<string, string> = {
  "tsconfig.json": `{ "compilerOptions": { "strict": true, "target": "es2022", "module": "nodenext", "declaration": true, "skipLibCheck": true }, "include": ["src"] }\n`,
  "src/a.ts": "export const a = 1;\n",
  "src/b.ts": "export const b = 1;\n",
  "README.md": "# notes\n",
};

/** Runs the CLI with args; output stays in memory so nothing lands in the repo. */
function cli(args: string[]) {
  return spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", timeout: 60_000 });
}

interface RunOptions {
  command: string[];
}

function run(dir: string, options: RunOptions): void {
  const result = spawnSync("git", options.command, { cwd: dir, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
}

/** A repo with the base files and the given files, committed. Not yet started. */
function init(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "sarhad-depth-"));
  dirs.push(dir);
  const all = { ...BASE, ...files };
  for (const file of Object.keys(all)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), all[file]);
  }
  for (const command of [["init", "-q"], ["config", "user.email", "t@x"], ["config", "user.name", "t"], ["add", "-A"], ["commit", "-qm", "base"]]) run(dir, { command });
  return dir;
}

test("a container scope that covers its leaf's files gives a clean scopes report, exit 0", () => {
  const dir = init({ ".scopes/a.yaml": "src/**: any\n", ".scopes/a.b.yaml": "src/a.ts: any\n" });
  const result = cli(["scopes", dir]);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), "result: clean");
});

test("a nested scope that reaches outside its parent is an ERROR with no file or glob, named by both agents", () => {
  const dir = init({ ".scopes/a.yaml": "src/a.ts:\n  edit: [x]\n", ".scopes/a.b.yaml": "src/b.ts: any\n" });
  const result = cli(["scopes", dir]);
  assert.equal(result.status, 1, result.stdout);
  assert.equal(result.stdout, "ERROR a.b reaches outside a: src/b.ts\nresult: 1 ERROR, 0 WARN\n");
  const json = cli(["scopes", dir, "--json"]);
  assert.equal(json.status, 1, json.stderr);
  assert.deepEqual(JSON.parse(json.stdout).findings, [{ level: "ERROR", agents: ["a.b", "a"], message: "a.b reaches outside a: src/b.ts" }]);
});

test("a nested agent whose parent has no scope file is an ERROR naming the missing parent", () => {
  const dir = init({ ".scopes/a.b.yaml": "src/a.ts: any\n" });
  const result = cli(["scopes", dir]);
  assert.equal(result.status, 1, result.stdout);
  assert.equal(result.stdout, "ERROR a.b's parent a has no scope file\nresult: 1 ERROR, 0 WARN\n");
});

test("an edit in a leaf's file is claimed by the leaf alone: the container claims nothing, exit 0", () => {
  const dir = init({ ".scopes/a.yaml": "src/**: any\n", ".scopes/a.b.yaml": "src/a.ts: any\n" });
  const started = cli(["start", dir]);
  assert.equal(started.status, 0, started.stderr);
  writeFileSync(join(dir, "src/a.ts"), "export const a = 2;\n");
  const checked = cli(["check", dir, "--json"]);
  assert.equal(checked.status, 0, checked.stderr);
  const report = JSON.parse(checked.stdout);
  assert.equal(report.exit, 0);
  const rows = report.changes.map((row: { agents: string[]; overlap: boolean; creep: boolean }) => ({ agents: row.agents, overlap: row.overlap, creep: row.creep }));
  assert.deepEqual(rows, [{ agents: ["a.b"], overlap: false, creep: false }]);
});

test("an edit outside every leaf is CREEP with no suspect, even though a container's glob covers it, exit 1", () => {
  const dir = init({ ".scopes/a.yaml": "src/**: any\n", ".scopes/a.b.yaml": "src/a.ts: any\n" });
  const started = cli(["start", dir]);
  assert.equal(started.status, 0, started.stderr);
  writeFileSync(join(dir, "src/b.ts"), "export const b = 2;\n");
  const checked = cli(["check", dir]);
  assert.equal(checked.status, 1, checked.stdout);
  assert.match(checked.stdout, /CREEP \(no scope claims it\)/);
  assert.doesNotMatch(checked.stdout, /suspect/);
});
