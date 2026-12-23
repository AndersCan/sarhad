import { type Chunk, pack, type Unit, unitOf } from "../pack.ts";
import assert from "node:assert/strict";
import { conflictRegions } from "../patch.ts";
import { conflictScope } from "./scope.ts";
import { conflictTopLevel } from "./top-level.ts";
import { test } from "node:test";

interface BlockOptions {
  names?: string[];
  rows?: number;
  statementLines?: number[];
  editsTopLevel?: true;
}

/** A unit of a.ts showing `rows` lines from `start` on. */
function block(start: number, options: BlockOptions): Unit {
  const rows = Array.from({ length: options.rows ?? 1 }, (_, index) => ({ text: "some_code();", line: start + index }));
  const claims = { edit: options.names ?? [], add: false };
  const statementLines = new Set(options.statementLines);
  return unitOf({ file: "a.ts", rows, entities: options.names ?? [], claims, statementLines, ...(options.editsTopLevel ? { editsTopLevel: true } : {}) });
}

function firstLines(chunks: Chunk[]): (number | undefined)[][] {
  return chunks.map((chunk) => chunk.units.map((unit) => unit.rows[0].line));
}

function scopesOf(chunks: Chunk[]): unknown[] {
  return chunks.map((chunk) => conflictScope(chunk, { chunks })["a.ts"]);
}

test("pack puts a file's blocks with top-level statements in one chunk, over the budget or not, and one chunk names them", () => {
  const units = [block(1, { statementLines: [1] }), block(20, { names: ["run"] }), block(40, { statementLines: [40] })];
  const chunks = pack(units, { budget: units[0].tokens + 1 });
  assert.deepEqual(firstLines(chunks), [[1, 40], [20]]);
  assert.deepEqual(scopesOf(chunks), [{ edit: ["<top-level>"] }, { edit: ["run"] }]);
});

test("pack keeps line order in a chunk that a later block with statements joined", () => {
  const units = [block(1, { statementLines: [1] }), block(20, { names: ["run"] }), block(40, { statementLines: [40] }), block(60, { rows: 60, names: ["big"] })];
  const [first, second, third] = units;
  assert.deepEqual(firstLines(pack(units, { budget: first.tokens + second.tokens + third.tokens }))[0], [1, 20, 40]);
});

test("pack does not cut a block whose every part would show statements", () => {
  const lines = Array.from({ length: 30 }, (_, index) => index + 1);
  const whole = block(1, { rows: 30, statementLines: lines });
  assert.deepEqual(pack([whole], { budget: 60 }).map((chunk) => chunk.units), [[whole]]);
});

test("pack cuts a large block, and keeps the parts that show statements together", () => {
  const cut = pack([block(1, { rows: 30, statementLines: [1, 30] })], { budget: 60 });
  assert.ok(cut.length > 1);
  const holding = cut.filter((chunk) => chunk.units.some((unit) => unit.rows.some((row) => row.line === 1 || row.line === 30)));
  assert.equal(holding.length, 1);
  assert.deepEqual(scopesOf(cut).filter((rule) => rule !== "append"), [{ edit: ["<top-level>"] }]);
});

test("conflictScope: when only markers read as statements, the file's first chunk alone names <top-level>", () => {
  const units = [block(1, { names: ["one"], editsTopLevel: true }), block(20, { names: ["two"], editsTopLevel: true })];
  assert.deepEqual(scopesOf(pack(units, { budget: units[0].tokens })), [{ edit: ["one", "<top-level>"] }, { edit: ["two"] }]);
});

test("conflictScope: a chunk that shows statements names <top-level>, not an earlier one", () => {
  const units = [block(1, { names: ["one"], editsTopLevel: true }), block(20, { statementLines: [20], editsTopLevel: true })];
  assert.deepEqual(scopesOf(pack(units, { budget: units[0].tokens })), [{ edit: ["one"] }, { edit: ["<top-level>"] }]);
});

interface ReadOptions {
  edit?: string[];
}

async function read(lines: string[], options: ReadOptions): Promise<{ statementLines: number[]; isEdited: boolean }> {
  const text = [...lines, ""].join("\n");
  const found = await conflictTopLevel("src/a.ts", { text, regions: conflictRegions(text), rule: { edit: options.edit ?? [], add: false } });
  return { statementLines: [...found.statementLines].sort((left, right) => left - right), isEdited: found.isEdited };
}

test("conflictTopLevel finds the statement lines of both sides and a diff3 base, not those of imports, declarations or context", async () => {
  const lines = ["before();", "<<<<<<< HEAD", 'import { a } from "./a";', "one();", "||||||| base", "two();", "=======", "export const three = 3;", "four();", ">>>>>>> feature", "after();"];
  assert.deepEqual(await read(lines, { edit: ["three"] }), { statementLines: [4, 6, 9], isEdited: true });
});

test("conflictTopLevel: a block inside a function edits no statement", async () => {
  const lines = ["export function run() {", "<<<<<<< HEAD", "  return 1;", "=======", "  return 2;", ">>>>>>> feature", "}"];
  assert.deepEqual(await read(lines, { edit: ["run"] }), { statementLines: [], isEdited: false });
});

test("conflictTopLevel: a one-line declaration has no statement line, but its markers read as statements", async () => {
  const lines = ["<<<<<<< HEAD", "export const a = 1;", "=======", "export const a = 2;", ">>>>>>> feature"];
  assert.deepEqual(await read(lines, { edit: ["a"] }), { statementLines: [], isEdited: true });
});

test("conflictTopLevel names what the markers misread: the function under a comment, and the members of one cut open", async () => {
  async function misread(lines: string[], options: ReadOptions): Promise<unknown> {
    const text = [...lines, ""].join("\n");
    return (await conflictTopLevel("src/a.ts", { text, regions: conflictRegions(text), rule: { edit: options.edit ?? [], add: false } })).misread;
  }
  const comment = ["<<<<<<< HEAD", "// one", "=======", "// two", ">>>>>>> feature", "export function keep() {", "  return 1;", "}"];
  assert.deepEqual(await misread(comment, {}), [{ name: "keep", line: 6 }]);
  const cut = ["<<<<<<< HEAD", "one();", "export function run() {", "  return 1;", "=======", "two();", "export function run() {", "  return 2;", ">>>>>>> feature", "}", "export function near() {", "  return 3;", "}"];
  assert.deepEqual(await misread(cut, { edit: ["run"] }), [{ name: "near", line: 11, inside: "run" }]);
});
