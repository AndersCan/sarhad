import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { tmpdir } from "node:os";

const CLI = fileURLToPath(new URL("../cli.ts", import.meta.url));
const STUB = 'throw new Error("skeleton-notimplemented");';

interface RunOptions { cwd: string }

function sarhad(args: string[], options: RunOptions) {
  return spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", cwd: options.cwd, timeout: 60_000 });
}

function git(args: string[], options: RunOptions) {
  const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
  const run = spawnSync("git", args, { cwd: options.cwd, encoding: "utf8", timeout: 60_000, env });
  return run.stdout.trim();
}

function write(repo: string, files: Record<string, string>): void {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(repo, path, ".."), { recursive: true });
    writeFileSync(join(repo, path), text);
  }
}

const MONEY = `/** An amount in cents. */
export interface Money {
  cents: number;
}

/** Adds two amounts. */
export function add(left: Money, right: Money): Money {
  ${STUB}
}
`;

const CART_HEAD = `import { add, type Money } from "./money.ts";

/** One line of a cart. */
export interface Line {
  price: Money;
  quantity: number;
}

/** The price of one line: its price times its quantity. */
export function lineTotal(line: Line): Money {
  ${STUB}
}

/** The sum of every line's total; no lines -> 0 cents. */
export function total(lines: Line[]): Money {
`;

const CART_TAIL = `}

export function count(lines: Line[]): number {
  return lines.length;
}
`;

/** A committed skeleton: two files, three stubs, two types and one finished function. */
function skeleton(): string {
  const repo = mkdtempSync(join(tmpdir(), "sarhad-match-"));
  git(["init", "-q", "-b", "main"], { cwd: repo });
  write(repo, { "src/money.ts": MONEY, "src/cart.ts": `${CART_HEAD}  ${STUB}\n${CART_TAIL}` });
  git(["add", "-A"], { cwd: repo });
  git(["commit", "-qm", "skeleton"], { cwd: repo });
  return repo;
}

interface JsonChunk {
  id: number;
  file: string;
  scope: Record<string, "any" | { edit: string[]; add?: true | string[] }>;
  units: { file: string; entities: string[]; context?: string[] }[];
}

/** Splits the stubs with a budget that puts each in a chunk of its own, then copies the scopes into `.scopes/`. */
function splitIntoScopes(repo: string): JsonChunk[] {
  const out = mkdtempSync(join(tmpdir(), "sarhad-match-out-"));
  const run = sarhad(["split", "implement", ".", "--match", "skeleton-notimplemented", "--max-tokens", "360", "--out", out, "--json"], { cwd: repo });
  assert.equal(run.status, 0, run.stderr);
  mkdirSync(join(repo, ".scopes"));
  for (const name of readdirSync(out).filter((file) => file.endsWith(".yaml"))) cpSync(join(out, name), join(repo, ".scopes", name));
  return JSON.parse(run.stdout).chunks;
}

test("split implement --match: only the stubs are work, each chunk's scope allows exactly its stubs, and the scopes check clean and start", () => {
  const repo = skeleton();
  const chunks = splitIntoScopes(repo);
  const work = chunks.flatMap((chunk) => chunk.units.flatMap((unit) => unit.entities.map((name) => `${unit.file}::${name}`)));
  work.sort();
  assert.deepEqual(work, ["src/cart.ts::lineTotal", "src/cart.ts::total", "src/money.ts::add"]);
  const edits = chunks.flatMap((chunk) => Object.entries(chunk.scope).flatMap(([file, rule]) => (rule === "any" ? [] : rule.edit.map((name) => `${file}::${name}`))));
  edits.sort();
  assert.deepEqual(edits, work, "every stub in exactly one edit list, and nothing else");
  const testFiles = chunks.flatMap((chunk) => Object.entries(chunk.scope).flatMap(([file, rule]) => (rule === "any" ? [`${file}: any`] : [])));
  assert.deepEqual(testFiles.sort(), ["src/cart.test.ts: any", "src/cart.total.test.ts: any", "src/money.test.ts: any"], "each chunk's test file is any: the first entity's chunk takes the plain name, a later one its own entity's");
  const cartChunks = chunks.filter((chunk) => chunk.scope["src/cart.ts"] !== undefined);
  assert.equal(cartChunks.length, 2, "src/cart.ts is cut over two chunks");
  for (const chunk of chunks) {
    for (const [file, rule] of Object.entries(chunk.scope)) {
      if (rule === "any") continue;
      const expected = rule.edit.flatMap((name) => {
        const capped = name.charAt(0).toUpperCase() + name.slice(1);
        return [`${name}*`, `${capped}*`];
      });
      assert.deepEqual(rule.add, expected, `chunk ${chunk.id}: ${file} adds a pattern and its capitalised one per stub`);
    }
  }
  const totalChunk = chunks.find((chunk) => chunk.units.some((unit) => unit.entities.includes("total")));
  assert.ok(totalChunk);
  const markdown = readFileSync(totalChunk.file, "utf8");
  assert.match(markdown, /## Context in src\/cart\.ts: imports, Line\n/);
  assert.match(markdown, /export interface Line \{\n {2}price: Money;\n {2}quantity: number;\n\}/);
  assert.doesNotMatch(markdown, /count/);
  const scopes = sarhad(["scopes", "."], { cwd: repo });
  assert.equal(scopes.status, 0, scopes.stdout + scopes.stderr);
  assert.match(scopes.stdout, /^result: clean$/m);
  const start = sarhad(["start", "."], { cwd: repo });
  assert.equal(start.status, 0, start.stdout + start.stderr);
});

test("split implement --match: filling a stub with a helper named by its pattern checks clean; changing a type it only reads is CREEP", () => {
  const repo = skeleton();
  splitIntoScopes(repo);
  const start = sarhad(["start", "."], { cwd: repo });
  assert.equal(start.status, 0, start.stdout + start.stderr);
  const filled = `${CART_HEAD}  return lines.reduce((sum, line) => add(sum, totalOf(line)), { cents: 0 });\n${CART_TAIL}
function totalOf(line: Line): Money {
  return { cents: line.price.cents * line.quantity };
}
`;
  write(repo, { "src/cart.ts": filled });
  const inside = sarhad(["check", "."], { cwd: repo });
  assert.equal(inside.status, 0, inside.stdout + inside.stderr);
  assert.doesNotMatch(inside.stdout, /CREEP/);
  write(repo, { "src/cart.ts": filled.replace("  quantity: number;\n", "  quantity: number;\n  note: string;\n") });
  const outside = sarhad(["check", "."], { cwd: repo });
  assert.equal(outside.status, 1, outside.stdout + outside.stderr);
  assert.match(outside.stdout, /Line.*CREEP/);
});
