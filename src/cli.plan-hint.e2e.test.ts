// `check` after a CREEP whose suspect's recorded scope was too narrow: a plan hint line per file, and `planHints` in `--json`.
import { after, test } from "node:test";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";

const CLI = fileURLToPath(new URL("./cli.ts", import.meta.url));

const TSCONFIG = `{ "compilerOptions": { "strict": true, "target": "es2022", "module": "nodenext", "declaration": true, "skipLibCheck": true }, "include": ["src"] }\n`;
const CART_V1 = "export interface Line {\n  price: number;\n  qty: number;\n}\n\nexport function total(lines: Line[]): number {\n  return 0;\n}\n";
const OTHER_V1 = "export function other(): number {\n  return 1;\n}\n";
const SCOPE = "src/cart.ts: { edit: [total] }\n";
const HINT_ENTRY = 'src/cart.ts: { edit: [total, Line], add: ["sumCents*"] }';
const SUM_CENTS = "\nfunction sumCents(lines: Line[]): number {\n  return 0;\n}\n";

const dirs: string[] = [];
after(() => { for (const dir of dirs) rmSync(dir, { recursive: true, force: true }); });

function cli(args: string[]) {
  return spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", timeout: 60_000 });
}

interface GitOptions {
  args: string[];
}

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

/** A committed repo whose untracked `.scopes/fill-cart.yaml` covers only `total`, then `sarhad start`. */
function started(): string {
  const dir = mkdtempSync(join(tmpdir(), "sarhad-planhint-"));
  dirs.push(dir);
  write(dir, { "tsconfig.json": TSCONFIG, "src/cart.ts": CART_V1, "src/other.ts": OTHER_V1 });
  for (const args of [["init", "-q"], ["config", "user.email", "t@x"], ["config", "user.name", "t"], ["add", "-A"], ["commit", "-qm", "base"]]) git(dir, { args });
  appendFileSync(join(dir, ".git", "info", "exclude"), ".scopes/\n");
  write(dir, { ".scopes/fill-cart.yaml": SCOPE });
  const result = cli(["start", dir]);
  assert.equal(result.status, 0, result.stderr);
  return dir;
}

/** The CREEP edits: a new `sumCents` function and a new optional member on `Line`. */
function editCart(dir: string): void {
  appendFileSync(join(dir, "src/cart.ts"), SUM_CENTS);
  const path = join(dir, "src/cart.ts");
  writeFileSync(path, readFileSync(path, "utf8").replace("qty: number;", "qty: number; note?: string;"));
}

function PLAN_HINT_LINE(dir: string): string {
  return `  plan hint (planner only; an editing agent must not edit .scopes or run start): if fill-cart's recorded scope was too narrow, set src/cart.ts: { edit: [total, Line], add: ["sumCents*"] } in .scopes/fill-cart.yaml, then run 'sarhad start --replan ${dir}'`;
}

test("text: the plan hint line follows the sumCents row, once, with the repo as passed", () => {
  const dir = started();
  editCart(dir);
  const result = cli(["check", dir]);
  assert.equal(result.status, 1, result.stderr);
  const lines = result.stdout.split("\n");
  const hints = lines.filter((line) => line.startsWith("  plan hint "));
  assert.deepEqual(hints, [PLAN_HINT_LINE(dir)]);
  const at = lines.findIndex((line) => /^ {2}\+ sumCents\b/.test(line));
  assert.ok(at >= 0, result.stdout);
  assert.equal(lines[at + 1], PLAN_HINT_LINE(dir), result.stdout);
});

test("--json: planHints holds the one hint, and the key sits right after changes", () => {
  const dir = started();
  editCart(dir);
  const result = cli(["check", dir, "--json"]);
  assert.equal(result.status, 1, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.deepEqual(report.planHints, [
    {
      file: "src/cart.ts",
      agent: "fill-cart",
      scopeFile: "fill-cart.yaml",
      action: "set",
      edit: ["Line"],
      add: ["sumCents*"],
      entry: HINT_ENTRY,
    },
  ]);
  const keys = Object.keys(report);
  assert.equal(keys[keys.indexOf("changes") + 1], "planHints", keys.join(","));
});

test("a CREEP in a file no scope covers gets no hint line and no planHints entry", () => {
  const dir = started();
  editCart(dir);
  appendFileSync(join(dir, "src/other.ts"), "\nexport function extra(): number {\n  return 2;\n}\n");
  const text = cli(["check", dir]);
  assert.equal(text.status, 1, text.stderr);
  assert.equal(text.stdout.split("\n").filter((line) => line.startsWith("  plan hint ")).length, 1, text.stdout);
  assert.match(text.stdout, /^ {2}\+ extra\b.*CREEP/m);
  const json = cli(["check", dir, "--json"]);
  assert.equal(json.status, 1, json.stderr);
  const report = JSON.parse(json.stdout);
  assert.deepEqual(report.planHints.map((hint: { file: string }) => hint.file), ["src/cart.ts"]);
});

test("a clean run prints no plan hint and planHints is []", () => {
  const dir = started();
  const text = cli(["check", dir]);
  assert.equal(text.status, 0, text.stderr);
  assert.doesNotMatch(text.stdout, /plan hint/);
  const json = cli(["check", dir, "--json"]);
  assert.equal(json.status, 0, json.stderr);
  assert.deepEqual(JSON.parse(json.stdout).planHints, []);
});

test("following the hint: the hinted entry, then start --replan, makes check exit 0", () => {
  const dir = started();
  editCart(dir);
  write(dir, { ".scopes/fill-cart.yaml": `${HINT_ENTRY}\n` });
  const replanned = cli(["start", "--replan", dir]);
  assert.equal(replanned.status, 0, replanned.stderr);
  const checked = cli(["check", dir]);
  assert.equal(checked.status, 0, checked.stdout + checked.stderr);
  assert.doesNotMatch(checked.stdout, /plan hint/);
});
