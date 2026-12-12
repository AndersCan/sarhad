import { fileCallerUnits, MENTION_MARK, NO_MARK } from "./units.ts";
import { type Row, unitOf } from "../split/pack.ts";
import assert from "node:assert/strict";
import { test } from "node:test";

const FILE = "src/app.ts";

/** A shown line that names the symbol. */
function mention(line: number) {
  return (text: string): Row => ({ text: MENTION_MARK + text, line });
}

/** A shown line that does not name the symbol. */
function plain(line: number) {
  return (text: string): Row => ({ text: NO_MARK + text, line });
}

interface UnitsOfOptions {
  lines: number[];
}

function unitsOf(text: string, options: UnitsOfOptions) {
  return fileCallerUnits(FILE, { text, lines: options.lines });
}

// fileCallerUnits: rules of the file's own units

test("fileCallerUnits: a file no grammar covers gives no units", async () => {
  const text = "# git\n\nRun `git()` to start.\n";
  assert.deepEqual(await fileCallerUnits("docs/git.md", { text, lines: [3] }), []);
});

const TWO_CALLS = "function a() {\n  git();\n  git();\n}\n";

test("fileCallerUnits: two mentions in one entity make one unit that names it once", async () => {
  assert.deepEqual(await unitsOf(TWO_CALLS, { lines: [2, 3] }), [
    unitOf({ file: FILE, entities: ["a"], rows: [plain(1)("function a() {"), mention(2)("  git();"), mention(3)("  git();"), plain(4)("}")] }),
  ]);
});

test("fileCallerUnits: enclosures that share a line merge into one unit naming both", async () => {
  const text = "function b() {\n  return git();\n} function c() {\n  return git();\n}\n";
  assert.deepEqual(await unitsOf(text, { lines: [2, 4] }), [
    unitOf({
      file: FILE,
      entities: ["b", "c"],
      rows: [plain(1)("function b() {"), mention(2)("  return git();"), plain(3)("} function c() {"), mention(4)("  return git();"), plain(5)("}")],
    }),
  ]);
});

test("fileCallerUnits: merging repeats until no two enclosures overlap, so a chain becomes one unit", async () => {
  const text = "function a() {\n  return git();\n} function b() {\n  return git();\n} function c() {\n  return git();\n}\n";
  assert.deepEqual(await unitsOf(text, { lines: [2, 4, 6] }), [
    unitOf({
      file: FILE,
      entities: ["a", "b", "c"],
      rows: [
        plain(1)("function a() {"),
        mention(2)("  return git();"),
        plain(3)("} function b() {"),
        mention(4)("  return git();"),
        plain(5)("} function c() {"),
        mention(6)("  return git();"),
        plain(7)("}"),
      ],
    }),
  ]);
});

test("fileCallerUnits: entities that start on one line are named in the file's order", async () => {
  const text = "function a() { git(); } function b() { git(); }\n";
  assert.deepEqual(await unitsOf(text, { lines: [1] }), [
    unitOf({ file: FILE, entities: ["a", "b"], rows: [mention(1)("function a() { git(); } function b() { git(); }")] }),
  ]);
});

test("fileCallerUnits: rows keep a carriage return, and a final newline adds no row", async () => {
  const text = "function a() {\r\n  return git();\r\n}\r\n";
  assert.deepEqual(await unitsOf(text, { lines: [2] }), [
    unitOf({ file: FILE, entities: ["a"], rows: [plain(1)("function a() {\r"), mention(2)("  return git();\r"), plain(3)("}\r")] }),
  ]);
});

test("fileCallerUnits: top-level code is named <top-level>, and an entity's line ends its run", async () => {
  const text = 'import { git } from "./git";\nimport { run } from "./run";\nfunction main() {\n  return run();\n}\n';
  assert.deepEqual(await unitsOf(text, { lines: [1] }), [
    unitOf({
      file: FILE,
      entities: ["<top-level>"],
      rows: [mention(1)('import { git } from "./git";'), plain(2)('import { run } from "./run";')],
    }),
  ]);
});

test("fileCallerUnits: a multi-line import is one top-level unit", async () => {
  const text = 'import {\n  git,\n  run,\n} from "./git.ts";\n';
  assert.deepEqual(await unitsOf(text, { lines: [2] }), [
    unitOf({ file: FILE, entities: ["<top-level>"], rows: [plain(1)("import {"), mention(2)("  git,"), plain(3)("  run,"), plain(4)('} from "./git.ts";')] }),
  ]);
});

test("fileCallerUnits: a blank or comment line ends a run of top-level lines", async () => {
  const text = 'import { git } from "./a";\n// note\nimport { git } from "./b";\n\nimport { git } from "./c";\n';
  assert.deepEqual(await unitsOf(text, { lines: [1, 3, 5] }), [
    unitOf({ file: FILE, entities: ["<top-level>"], rows: [mention(1)('import { git } from "./a";')] }),
    unitOf({ file: FILE, entities: ["<top-level>"], rows: [mention(3)('import { git } from "./b";')] }),
    unitOf({ file: FILE, entities: ["<top-level>"], rows: [mention(5)('import { git } from "./c";')] }),
  ]);
});

test("fileCallerUnits: a mention in a method names the class that holds it", async () => {
  const text = "class Repo {\n  open() {\n    return git();\n  }\n}\n";
  assert.deepEqual(await unitsOf(text, { lines: [3] }), [
    unitOf({
      file: FILE,
      entities: ["Repo"],
      rows: [plain(1)("class Repo {"), plain(2)("  open() {"), mention(3)("    return git();"), plain(4)("  }"), plain(5)("}")],
    }),
  ]);
});
