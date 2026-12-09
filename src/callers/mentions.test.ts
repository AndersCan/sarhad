import { enclosing, mentionLines } from "./mentions.ts";
import assert from "node:assert/strict";
import { extract } from "../entities.ts";
import { test } from "node:test";

const TS_FILE = "src/store.ts";

test("mentionLines is an empty list for empty text in a supported file", async function () {
  assert.deepEqual(await mentionLines(TS_FILE, { text: "", name: "git" }), []);
});

test("mentionLines counts a parameter that carries the name", async function () {
  const text = "function run(git: string) {\n  return 1;\n}\n";
  assert.deepEqual(await mentionLines(TS_FILE, { text, name: "git" }), [1]);
});

test("mentionLines is undefined for a file with no grammar even when the text is empty", async function () {
  assert.equal(await mentionLines("notes.txt", { text: "", name: "git" }), undefined);
});

test("enclosing is undefined when there are no entities", function () {
  assert.equal(enclosing(1, { entities: [] }), undefined);
});

test("enclosing is undefined for a line past the end of the file", async function () {
  const entities = (await extract(TS_FILE, "const a = 1;\n")) ?? [];
  assert.equal(enclosing(9, { entities }), undefined);
});

test("enclosing keeps a top-level line that sits before an entity out of that entity's range", async function () {
  const text = "run(1);\nrun(2);\nfunction f() {\n  return 3;\n}\n";
  const entities = (await extract(TS_FILE, text)) ?? [];
  assert.deepEqual(enclosing(1, { entities }), { names: ["<top-level>"], start: 1, end: 2 });
});

test("enclosing treats the last line of an entity as occupied even when top-level code shares it", async function () {
  const text = "run(1);\nfunction f() {\n} run(2);\nrun(3);\n";
  const entities = (await extract(TS_FILE, text)) ?? [];
  assert.deepEqual(enclosing(4, { entities }), { names: ["<top-level>"], start: 4, end: 4 });
});

test("enclosing bounds a run of plain top-level lines by the blank line before it and after it", async function () {
  const text = "import a from \"a\";\nimport b from \"b\";\n\nimport c from \"c\";\n";
  const entities = (await extract(TS_FILE, text)) ?? [];
  assert.deepEqual(enclosing(2, { entities }), { names: ["<top-level>"], start: 1, end: 2 });
  assert.deepEqual(enclosing(4, { entities }), { names: ["<top-level>"], start: 4, end: 4 });
});
