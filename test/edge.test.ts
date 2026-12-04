// One test per hand-tested edge case: a real git repo in a temp dir, `start`, an edit, `check --json`.
import { after, test } from "node:test";
import { dirname, join } from "node:path";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";

const CLI = fileURLToPath(new URL("../src/cli.ts", import.meta.url));

type Row = {
  file: string; path: string; type: string; oldFile?: string; oldPath?: string;
  agents: string[]; why: string; creep: boolean; overlap: boolean; sig: boolean;
};
type Report = { changes: Row[]; cosmetic: string[]; newErrors: unknown[]; exit: number };
type Checked = { report: Report; code: number };
type Edit = { file: string; from: string; to: string };
type RowKey = { key: string };
type ExitCode = { exit: number };

const dirs: string[] = [];
after(() => { for (const dir of dirs) rmSync(dir, { recursive: true, force: true }); });

const BASE: Record<string, string> = {
  "tsconfig.json": `{ "compilerOptions": { "strict": true, "target": "es2022", "module": "nodenext", "declaration": true, "skipLibCheck": true }, "include": ["src"] }\n`,
  "src/a.ts": `import { x } from "./b.js";

export function foo(n: number): number {
  return n + x;
}

export class Box {
  size = 1;
  grow(): void {
    this.size++;
  }
}
`,
  "src/b.ts": "export const x = 1;\n",
  "README.md": "# notes\n",
};
const FOO = "export function foo(n: number): number {\n  return n + x;\n}\n";

/** Base repo plus `.scopes/<agent>.yaml` files, committed, `sarhad start` run. */
function repo(scopes: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "sarhad-edge-"));
  dirs.push(dir);
  write(dir, BASE);
  write(dir, Object.fromEntries(Object.entries(scopes).map(([agent, yaml]) => [`.scopes/${agent}.yaml`, yaml])));
  for (const args of [["init", "-q"], ["config", "user.email", "t@x"], ["config", "user.name", "t"], ["add", "-A"], ["commit", "-qm", "base"]]) {
    const result = spawnSync("git", args, { cwd: dir, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
  }
  const start = spawnSync(process.execPath, [CLI, "start", dir], { encoding: "utf8" });
  assert.equal(start.status, 0, start.stderr);
  return dir;
}

/** Writes files relative to dir, creating directories. */
function write(dir: string, files: Record<string, string>): void {
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), text);
  }
}

/** Replaces the one occurrence of `from` in an existing file. */
function edit(dir: string, options: Edit): void {
  const path = join(dir, options.file);
  const text = readFileSync(path, "utf8");
  assert.ok(text.includes(options.from), `${options.file} does not contain ${JSON.stringify(options.from)}`);
  writeFileSync(path, text.replace(options.from, options.to));
}

/** The fields of a `check --json` report that these tests read. */
function isReport(value: unknown): value is Report {
  return value instanceof Object && "changes" in value && Array.isArray(value.changes)
    && "cosmetic" in value && Array.isArray(value.cosmetic)
    && "newErrors" in value && Array.isArray(value.newErrors)
    && "exit" in value && typeof value.exit === "number";
}

/** Runs `check --json`; stdout stays in memory so nothing lands in the repo. */
function check(dir: string): Checked {
  const result = spawnSync(process.execPath, [CLI, "check", dir, "--json"], { encoding: "utf8" });
  const parsed: unknown = JSON.parse(result.stdout);
  if (!isReport(parsed)) throw new Error(`not a check report: ${result.stdout}`);
  return { report: parsed, code: result.status ?? -1 };
}

/** The row for `file::path`; fails with the rows that exist if it is absent. */
function row(report: Report, options: RowKey): Row {
  const key = options.key;
  const at = key.indexOf("::");
  const file = key.slice(0, at);
  const path = key.slice(at + 2);
  const found = report.changes.find((change) => change.file === file && change.path === path);
  const keys: string[] = [];
  for (const change of report.changes) keys.push(`${change.file}::${change.path}`);
  const listed = keys.join(", ");
  assert.ok(found, `no row ${key}; rows: ${listed}`);
  return found;
}

/** Every case: the process exit code matches the report, and the tree is error-free. */
function expectExit(checked: Checked, options: ExitCode): void {
  assert.equal(checked.code, options.exit);
  assert.equal(checked.report.exit, checked.code);
  assert.equal(checked.report.newErrors.length, 0);
}

test("untracked file under any: its new entity is the agent's, a stray file is CREEP", () => {
  const dir = repo({ n: "src/new/**: any\n" });
  write(dir, { "src/new/h.ts": "export function hello() { return 1; }\n", "src/c.ts": "export const y = 2;\n" });
  const checked = check(dir);
  const hello = row(checked.report, { key: "src/new/h.ts::hello" });
  assert.equal(hello.type, "added");
  assert.deepEqual(hello.agents, ["n"]);
  assert.equal(hello.creep, false);
  assert.equal(row(checked.report, { key: "src/c.ts::y" }).creep, true);
  expectExit(checked, { exit: 1 });
});

test("rename in scope: one change, renamed, not CREEP", () => {
  const dir = repo({ r: "src/a.ts:\n  edit: [foo, bar]\n" });
  edit(dir, { file: "src/a.ts", from: "function foo", to: "function bar" });
  const checked = check(dir);
  assert.equal(checked.report.changes.length, 1);
  const bar = row(checked.report, { key: "src/a.ts::bar" });
  assert.equal(bar.type, "renamed");
  assert.equal(bar.oldPath, "foo");
  assert.deepEqual(bar.agents, ["r"]);
  assert.equal(bar.creep, false);
  expectExit(checked, { exit: 0 });
});

test("move in scope: one change, moved from a.ts, not CREEP", () => {
  const dir = repo({ m: "src/a.ts:\n  edit: [foo]\nsrc/b.ts: append\n" });
  edit(dir, { file: "src/a.ts", from: FOO + "\n", to: "" });
  edit(dir, { file: "src/b.ts", from: "export const x = 1;\n", to: "export const x = 1;\n\n" + FOO });
  const checked = check(dir);
  assert.equal(checked.report.changes.length, 1);
  const moved = row(checked.report, { key: "src/b.ts::foo" });
  assert.equal(moved.type, "moved");
  assert.equal(moved.oldFile, "src/a.ts");
  assert.deepEqual(moved.agents, ["m"]);
  assert.equal(moved.creep, false);
  expectExit(checked, { exit: 0 });
});

test("OVERLAP: two agents may edit the same entity, flagged but not a failure", () => {
  const dir = repo({
    p: "src/a.ts:\n  edit: [foo]\n",
    q: "src/a.ts:\n  edit: [foo]\n",
  });
  edit(dir, { file: "src/a.ts", from: "n + x", to: "n + x + 1" });
  const checked = check(dir);
  const foo = row(checked.report, { key: "src/a.ts::foo" });
  assert.equal(foo.type, "modified");
  assert.deepEqual([...foo.agents].sort(), ["p", "q"]);
  assert.equal(foo.overlap, true);
  assert.equal(foo.creep, false);
  expectExit(checked, { exit: 0 });
});

test("non-code file: an in-scope doc edit is the agent's, a new text file is CREEP", () => {
  const dir = repo({ d: "README.md: any\n" });
  edit(dir, { file: "README.md", from: "# notes\n", to: "# notes\nmore\n" });
  write(dir, { "notes.txt": "x\n" });
  const checked = check(dir);
  const readme = row(checked.report, { key: "README.md::<file>" });
  assert.equal(readme.type, "modified");
  assert.deepEqual(readme.agents, ["d"]);
  assert.equal(readme.creep, false);
  const notes = row(checked.report, { key: "notes.txt::<file>" });
  assert.equal(notes.type, "added");
  assert.equal(notes.creep, true);
  expectExit(checked, { exit: 1 });
});

test("member of a CREEP container: the container is reported once, the member is not", () => {
  const dir = repo({ f: "src/a.ts:\n  edit: [foo]\n" });
  edit(dir, { file: "src/a.ts", from: "this.size++", to: "this.size += 2" });
  const checked = check(dir);
  const box = row(checked.report, { key: "src/a.ts::Box" });
  assert.equal(box.creep, true);
  assert.equal(box.why, "Box not in f's edit list");
  const grow = row(checked.report, { key: "src/a.ts::Box::grow" });
  assert.equal(grow.creep, false);
  assert.equal(grow.why, "see container");
  assert.equal(checked.report.changes.filter((change) => change.creep).length, 1);
  expectExit(checked, { exit: 1 });
});

test("import change: the <top-level> entity is modified, in scope, not CREEP", () => {
  const dir = repo({ f: "src/a.ts:\n  edit: [foo]\n" });
  edit(dir, {
    file: "src/a.ts",
    from: 'import { x } from "./b.js";\n',
    to: 'import { readFileSync } from "node:fs";\nimport { x } from "./b.js";\n',
  });
  const checked = check(dir);
  assert.equal(checked.report.changes.length, 1);
  const top = row(checked.report, { key: "src/a.ts::<top-level>" });
  assert.equal(top.type, "modified");
  assert.deepEqual(top.agents, ["f"]);
  assert.equal(top.creep, false);
  assert.equal(top.overlap, false);
  expectExit(checked, { exit: 0 });
});
