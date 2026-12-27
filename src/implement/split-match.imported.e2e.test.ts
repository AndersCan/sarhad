// `split implement --match`: a stub shows the declarations it uses from the repository's other files, beside it.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { tmpdir } from "node:os";

const CLI = fileURLToPath(new URL("../cli.ts", import.meta.url));
const GIT_ENV = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };

const TYPES = [
  "export interface Money {",
  "  cents: number;",
  "  currency: string;",
  "}",
  "",
  "export interface Item {",
  "  name: string;",
  "  price: Money;",
  "}",
  "",
  "export interface Shipping {",
  "  days: number;",
  "}",
  "",
].join("\n");

const CART_ONE = [
  'import { type Item } from "./types.ts";',
  "",
  "// Price of one item.",
  "export function priceOf(item: Item): number {",
  '  throw new Error("skeleton-notimplemented");',
  "}",
  "",
].join("\n");

const CART_TWO = [
  'import { type Item } from "./types.ts";',
  "",
  "// Price of one item.",
  "export function priceOf(item: Item): number {",
  '  throw new Error("skeleton-notimplemented");',
  "}",
  "",
  "// Total of the items.",
  "export function totalOf(items: Item[]): number {",
  '  throw new Error("skeleton-notimplemented");',
  "}",
  "",
].join("\n");

const UTIL = [
  "// Formats an amount in cents.",
  "export function fmt(cents: number): string {",
  '  throw new Error("skeleton-notimplemented");',
  "}",
  "",
].join("\n");

const CART_THREE = [
  'import { fmt } from "./util.ts";',
  "",
  "// Label of one amount.",
  "export function label(cents: number): string {",
  "  if (cents < 0) return fmt(-cents);",
  '  throw new Error("skeleton-notimplemented");',
  "}",
  "",
].join("\n");

const LEDGER = [
  "export interface Ledger {",
  ...Array.from({ length: 60 }, (_, index) => `  field${index}: string;`),
  "}",
  "",
].join("\n");

const CART_FOUR = [
  'import { type Ledger } from "./big.ts";',
  "",
  "// A note on an audit.",
  "export interface Note {",
  "  text: string;",
  "}",
  "",
  "// Audit of one ledger.",
  "export function audit(ledger: Ledger, note: Note): string {",
  '  throw new Error("skeleton-notimplemented");',
  "}",
  "",
].join("\n");

const CART_FIVE = [
  'import { z } from "zod";',
  'import { gone } from "./missing.ts";',
  "",
  "// Parses one raw value.",
  "export function parse(raw: unknown): number {",
  "  if (gone(raw)) return z.number().parse(raw);",
  '  throw new Error("skeleton-notimplemented");',
  "}",
  "",
].join("\n");

interface Unit {
  file: string;
  entities: string[];
  context?: string[];
}

interface Report {
  maxTokens: number;
  chunks: { tokens: number; units: Unit[] }[];
}

interface SplitOptions {
  repo: string;
  maxTokens: number;
}

interface UnitOfOptions {
  report: Report;
  file: string;
  entity: string;
}

interface ChunkWithOptions {
  chunks: string[];
  text: string;
}

interface CountOptions {
  text: string;
  needle: string;
}

/** A committed repository holding `files`, by path. */
function repoWith(files: Record<string, string>): string {
  const repo = mkdtempSync(join(tmpdir(), "sarhad-imported-"));
  spawnSync("git", ["init", "-q", "-b", "main"], { cwd: repo, env: GIT_ENV });
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(repo, path)), { recursive: true });
    writeFileSync(join(repo, path), text);
  }
  spawnSync("git", ["add", "-A"], { cwd: repo, env: GIT_ENV });
  spawnSync("git", ["commit", "-qm", "skeleton"], { cwd: repo, env: GIT_ENV });
  return repo;
}

/** Every file under `dir`, by path. */
function filesUnder(dir: string): string[] {
  const found: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) found.push(...filesUnder(path));
    else found.push(path);
  }
  return found;
}

/** The `--json` report of a split of the repository's stubs. */
function splitJson(options: SplitOptions): Report {
  const args = [CLI, "split", "implement", "--match", "skeleton-notimplemented", "--max-tokens", String(options.maxTokens), "--json"];
  const run = spawnSync(process.execPath, args, { cwd: options.repo, encoding: "utf8", timeout: 60_000 });
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(run.stdout);
}

/** The text of each chunk file the same split writes. */
function splitChunks(options: SplitOptions): string[] {
  const out = mkdtempSync(join(tmpdir(), "sarhad-imported-out-"));
  const args = [CLI, "split", "implement", "--match", "skeleton-notimplemented", "--max-tokens", String(options.maxTokens), "--out", out];
  const run = spawnSync(process.execPath, args, { cwd: options.repo, encoding: "utf8", timeout: 60_000 });
  assert.equal(run.status, 0, run.stderr);
  const texts: string[] = [];
  for (const path of filesUnder(out)) {
    if (path.endsWith(".md")) texts.push(readFileSync(path, "utf8"));
  }
  return texts;
}

function unitOf(options: UnitOfOptions): Unit {
  const units: Unit[] = [];
  for (const chunk of options.report.chunks) units.push(...chunk.units);
  const found = units.find((unit) => unit.file === options.file && unit.entities.includes(options.entity));
  assert.ok(found, `${options.file} ${options.entity} is a unit`);
  return found;
}

function chunkWith(options: ChunkWithOptions): string {
  const found = options.chunks.find((chunk) => chunk.includes(options.text));
  assert.ok(found, `a chunk holds ${options.text}`);
  return found;
}

function count(options: CountOptions): number {
  return options.text.split(options.needle).length - 1;
}

test("split implement --match: a stub shows the imported interface it uses whole, with the type that interface names, and not the unused one", () => {
  const repo = repoWith({ "src/types.ts": TYPES, "src/cart.ts": CART_ONE });
  const report = splitJson({ repo, maxTokens: 2000 });
  const unit = unitOf({ report, file: "src/cart.ts", entity: "priceOf" });
  assert.ok(unit.context?.includes("src/types.ts::Item"), "the context lists Item");
  assert.ok(unit.context?.includes("src/types.ts::Money"), "the context lists Money, which Item names");
  assert.ok(!unit.context?.some((name) => name.includes("Shipping")), "the context does not list Shipping");
  const chunk = chunkWith({ chunks: splitChunks({ repo, maxTokens: 2000 }), text: "priceOf" });
  assert.match(chunk, /^## Context in src\/types\.ts: .*\bItem\b/m);
  assert.ok(chunk.includes("interface Item {\n  name: string;\n  price: Money;\n}"), "Item is shown whole");
  assert.ok(chunk.includes("interface Money {\n  cents: number;\n  currency: string;\n}"), "Money is shown whole");
  assert.doesNotMatch(chunk, /Shipping/);
});

test("split implement --match: two stubs in one chunk that use the same imported interface show it once", () => {
  const repo = repoWith({ "src/types.ts": TYPES, "src/cart.ts": CART_TWO });
  const chunk = chunkWith({ chunks: splitChunks({ repo, maxTokens: 2000 }), text: "priceOf" });
  assert.ok(chunk.includes("totalOf"), "both stubs are in the chunk");
  assert.equal(count({ text: chunk, needle: "interface Item {" }), 1, "Item is shown once");
  assert.equal(count({ text: chunk, needle: "## Context in src/types.ts" }), 1, "one context block for src/types.ts");
});

test("split implement --match: an imported function that is itself a stub in the chunk is not shown again as context", () => {
  const repo = repoWith({ "src/util.ts": UTIL, "src/cart.ts": CART_THREE });
  const chunk = chunkWith({ chunks: splitChunks({ repo, maxTokens: 2000 }), text: "label(" });
  assert.ok(chunk.includes("export function fmt("), "fmt is in the chunk as work");
  assert.equal(count({ text: chunk, needle: "export function fmt(" }), 1, "fmt is shown once");
  assert.doesNotMatch(chunk, /## Context in src\/util\.ts/);
});

test("split implement --match: a large imported interface past half the budget is left out, the file's own small one stays, and no chunk is over --max-tokens", () => {
  const repo = repoWith({ "src/big.ts": LEDGER, "src/cart.ts": CART_FOUR });
  const report = splitJson({ repo, maxTokens: 400 });
  assert.equal(report.maxTokens, 400);
  for (const chunk of report.chunks) assert.ok(chunk.tokens <= 400, `chunk of ${chunk.tokens} tokens is within 400`);
  const unit = unitOf({ report, file: "src/cart.ts", entity: "audit" });
  assert.ok(unit.context?.includes("Note"), "the file's own Note stays");
  assert.ok(!unit.context?.some((name) => name.startsWith("src/big.ts::")), "Ledger from big.ts is left out");
  const chunk = chunkWith({ chunks: splitChunks({ repo, maxTokens: 400 }), text: "audit(" });
  assert.ok(chunk.includes("interface Note {"), "Note is shown");
  assert.doesNotMatch(chunk, /field0: string/);
});

test("split implement --match: a package import and a missing file add no declaration context and do not fail the split", () => {
  const repo = repoWith({ "src/cart.ts": CART_FIVE });
  const unit = unitOf({ report: splitJson({ repo, maxTokens: 2000 }), file: "src/cart.ts", entity: "parse" });
  for (const name of unit.context ?? []) assert.match(name, /^import:\d+$/, `${name} is an import line`);
  const chunk = chunkWith({ chunks: splitChunks({ repo, maxTokens: 2000 }), text: "parse(" });
  assert.doesNotMatch(chunk, /^## Context in .*(zod|missing)/m);
});
