// Arrow-const body edits in a real git repo: `start`, an edit, `check`. The tsc plugin runs only with a tsconfig.json.
import { after, test } from "node:test";
import { dirname, join } from "node:path";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";

const CLI = fileURLToPath(new URL("./cli.ts", import.meta.url));

type Row = { file: string; path: string; type: string; sig: boolean };
type Report = { changes: Row[]; exit: number };

const dirs: string[] = [];
after(() => { for (const dir of dirs) rmSync(dir, { recursive: true, force: true }); });

const TSCONFIG = `{ "compilerOptions": { "strict": true, "target": "es2022", "module": "nodenext", "declaration": true, "skipLibCheck": true }, "include": ["src"] }\n`;
const MODULE_SOURCE = "const add = (a: number, b: number) => a + b;\nexport const sum = (a: number, b: number) => add(a, b);\n";
const BODY_EDIT = "export const sum = (a: number, b: number) => add(b, a);\n";
const RETURN_EDIT = "export const sum = (a: number, b: number): string => String(add(a, b));\n";

function cli(args: string[]) {
  return spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", timeout: 60_000 });
}

/** A git repo with `src/m.ts`, an optional tsconfig.json, and `.scopes/n.yaml` claiming m.ts; `start` already run. */
interface RepoOptions { source?: string; file?: string }

function repo(withTsconfig: boolean, options: RepoOptions = {}): string {
  const dir = mkdtempSync(join(tmpdir(), "sarhad-arrow-"));
  dirs.push(dir);
  const file = options.file ?? "src/m.ts";
  const files: Record<string, string> = { [file]: options.source ?? MODULE_SOURCE, ".scopes/n.yaml": `${file}: any\n` };
  if (withTsconfig) files["tsconfig.json"] = TSCONFIG;
  for (const name of Object.keys(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), files[name]);
  }
  const steps = [["init", "-q"], ["config", "user.email", "t@x"], ["config", "user.name", "t"], ["add", "-A"], ["commit", "-qm", "base"]];
  for (const args of steps) {
    const result = spawnSync("git", args, { cwd: dir, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
  }
  assert.equal(cli(["start", dir]).status, 0);
  return dir;
}

interface EditSumOptions { line: string }

/** Replaces the sum line of src/m.ts with options.line. */
function editSum(dir: string, options: EditSumOptions): void {
  const addLine = "const add = (a: number, b: number) => a + b;\n";
  writeFileSync(join(dir, "src/m.ts"), addLine + options.line);
}

interface EditSourceOptions { source: string; file?: string }

/** Replaces options.file (default src/m.ts) with options.source. */
function editSource(dir: string, options: EditSourceOptions): void {
  writeFileSync(join(dir, options.file ?? "src/m.ts"), options.source);
}

interface CheckRowOptions { path: string; file?: string }

/** `check --json`, returning the report and the row for options.file (default src/m.ts)::options.path. */
function checkRow(dir: string, options: CheckRowOptions): { report: Report; row: Row } {
  const { path } = options;
  const file = options.file ?? "src/m.ts";
  const result = cli(["check", dir, "--json"]);
  assert.ok(result.status === 0 || result.status === 1, `check exited ${result.status}: ${result.stderr}`);
  const report: Report = JSON.parse(result.stdout);
  const row = report.changes.find((change) => change.file === file && change.path === path);
  const keys = report.changes.map((change) => `${change.file}::${change.path}`);
  const listed = keys.join(" ");
  assert.ok(row, `no row ${file}::${path}; rows: ${listed}`);
  return { report, row };
}

function checkSum(dir: string): { report: Report; row: Row } {
  return checkRow(dir, { path: "sum" });
}

test("a body-only edit of a one-line arrow const is not a signature change when tsc sees no API change", () => {
  const dir = repo(true);
  editSum(dir, { line: BODY_EDIT });
  const { row } = checkSum(dir);
  assert.equal(row.sig, false);
});

test("the same body-only edit prints a body line in text mode", () => {
  const dir = repo(true);
  editSum(dir, { line: BODY_EDIT });
  const result = cli(["check", dir]);
  assert.match(result.stdout, /~ sum\s+body/);
});

test("a return type added to the arrow const is still a signature change", () => {
  const dir = repo(true);
  editSum(dir, { line: RETURN_EDIT });
  const { row } = checkSum(dir);
  assert.equal(row.sig, true);
});

test("without a tsconfig the plugin does not run, so a body-only edit keeps sig true", () => {
  const dir = repo(false);
  editSum(dir, { line: BODY_EDIT });
  const { row } = checkSum(dir);
  assert.equal(row.sig, true);
});

test("a body-only edit of a generator function expression is not a signature change", () => {
  const dir = repo(true, { source: "export const h = function* (a: number) { yield a; };\n" });
  editSource(dir, { source: "export const h = function* (a: number) { yield a + 1; };\n" });
  const { row } = checkRow(dir, { path: "h" });
  assert.equal(row.sig, false);
});

test("a body-only edit of a class field arrow is not a signature change", () => {
  const dir = repo(true, { source: "export class A { h = (a: number) => a; }\n" });
  editSource(dir, { source: "export class A { h = (a: number) => a + 1; }\n" });
  const { row } = checkRow(dir, { path: "A::h" });
  assert.equal(row.sig, false);
});

test("a parameter type change on a class field arrow is still a signature change", () => {
  const dir = repo(true, { source: "export class A { h = (a: number) => a; }\n" });
  editSource(dir, { source: "export class A { h = (a: string) => a; }\n" });
  const { row } = checkRow(dir, { path: "A::h" });
  assert.equal(row.sig, true);
});

test("an inferred return type change on an unannotated arrow const is still a signature change", () => {
  const dir = repo(true);
  editSum(dir, { line: "export const sum = (a: number, b: number) => String(add(a, b));\n" });
  const { row } = checkSum(dir);
  assert.equal(row.sig, true);
});

test("a body-only edit in a file outside the tsconfig include is still a signature change", () => {
  const file = "lib/m.ts";
  const dir = repo(true, { file });
  editSource(dir, { file, source: "const add = (a: number, b: number) => a + b;\nexport const sum = (a: number, b: number) => add(b, a);\n" });
  const { row } = checkRow(dir, { path: "sum", file });
  assert.equal(row.sig, true);
});
