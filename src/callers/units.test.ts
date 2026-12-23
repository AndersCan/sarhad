import { fileCallerUnits, MENTION_MARK, NO_MARK } from "./units.ts";
import { type Row, unitOf } from "../split/pack.ts";
import assert from "node:assert/strict";
import { test } from "node:test";

const FILE = "src/app.ts";

function mention(line: number) {
  return (text: string): Row => ({ text: MENTION_MARK + text, line });
}

function plain(line: number) {
  return (text: string): Row => ({ text: NO_MARK + text, line });
}

test("fileCallerUnits: a last line with no final newline is still shown", async () => {
  const text = "function a() {\n  git();\n}";
  assert.deepEqual(await fileCallerUnits(FILE, { text, lines: [2] }), [
    unitOf({ file: FILE, entities: ["a"], rows: [plain(1)("function a() {"), mention(2)("  git();"), plain(3)("}")] }),
  ]);
});

test("fileCallerUnits: two tests whose suite title holds :: stay two units", async () => {
  const text = [
    `describe("Repo::log", () => {`,
    `  test("one", () => { git(["a"]); });`,
    `  test("two", () => { git(["b"]); });`,
    `});`,
    "",
  ].join("\n");
  assert.deepEqual(await fileCallerUnits("src/repo.test.ts", { text, lines: [2, 3] }), [
    unitOf({ file: "src/repo.test.ts", entities: ["describe Repo::log > test one"], rows: [mention(2)('  test("one", () => { git(["a"]); });')] }),
    unitOf({ file: "src/repo.test.ts", entities: ["describe Repo::log > test two"], rows: [mention(3)('  test("two", () => { git(["b"]); });')] }),
  ]);
});

test("fileCallerUnits: no line given gives no units", async () => {
  assert.deepEqual(await fileCallerUnits(FILE, { text: "function a() {\n  git();\n}\n", lines: [] }), []);
});

test("fileCallerUnits: only the given lines are marked; the unit's other lines show plain", async () => {
  const text = "function a() {\n  git();\n  git();\n}\n";
  assert.deepEqual(await fileCallerUnits(FILE, { text, lines: [3] }), [
    unitOf({ file: FILE, entities: ["a"], rows: [plain(1)("function a() {"), plain(2)("  git();"), mention(3)("  git();"), plain(4)("}")] }),
  ]);
});

test("fileCallerUnits: a given line no top-level code holds adds nothing", async () => {
  const text = "function a() {\n  git();\n}\n\n";
  assert.deepEqual(await fileCallerUnits(FILE, { text, lines: [4] }), []);
});

test("fileCallerUnits: lines given out of order or twice give the same units as once in order", async () => {
  const text = "function a() {\n  git();\n}\nfunction b() {\n  git();\n}\n";
  assert.deepEqual(await fileCallerUnits(FILE, { text, lines: [5, 2, 5] }), [
    unitOf({ file: FILE, entities: ["a"], rows: [plain(1)("function a() {"), mention(2)("  git();"), plain(3)("}")] }),
    unitOf({ file: FILE, entities: ["b"], rows: [plain(4)("function b() {"), mention(5)("  git();"), plain(6)("}")] }),
  ]);
});
