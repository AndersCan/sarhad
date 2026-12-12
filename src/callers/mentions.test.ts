import { enclosing, mentionCountOutsideComments, mentionedOutsideComments, mentionLines, mentionOffsets } from "./mentions.ts";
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

test("mentionLines counts a regex literal whose pattern names the symbol as a whole word", async function () {
  const text = "const pattern = /applyDiscount\\(/;\n";
  assert.deepEqual(await mentionLines(TS_FILE, { text, name: "applyDiscount" }), [1]);
});

test("mentionLines does not count a regex literal whose pattern holds the name only as part of a longer word", async function () {
  const text = "const pattern = /applyDiscountTotal/;\n";
  assert.deepEqual(await mentionLines(TS_FILE, { text, name: "applyDiscount" }), []);
});

test("mentionLines still skips a string and a comment that hold the name", async function () {
  const text = "const s = \"applyDiscount\";\n// applyDiscount\n";
  assert.deepEqual(await mentionLines(TS_FILE, { text, name: "applyDiscount" }), []);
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

test("mentionOffsets is undefined for a file with no grammar", async function () {
  assert.equal(await mentionOffsets("notes.txt", { text: "git", name: "git" }), undefined);
});

test("mentionOffsets returns the start offset of each identifier that names the symbol, ascending", async function () {
  const text = "git(git, 1);\nfoo(git);\n";
  assert.deepEqual(await mentionOffsets(TS_FILE, { text, name: "git" }), [0, 4, 17]);
});

test("mentionOffsets skips identifiers that hold another name", async function () {
  const text = "foo(bar, git);\n";
  assert.deepEqual(await mentionOffsets(TS_FILE, { text, name: "git" }), [9]);
});

test("mentionOffsets skips a string and a comment that hold the name", async function () {
  const text = "const s = \"git\";\n// git\n";
  assert.deepEqual(await mentionOffsets(TS_FILE, { text, name: "git" }), []);
});

test("mentionLines counts a regex pattern whose name sits at its very start", async function () {
  const text = "const pattern = /git.x/;\n";
  assert.deepEqual(await mentionLines(TS_FILE, { text, name: "git" }), [1]);
});

test("mentionLines counts a regex pattern whose name sits at its very end", async function () {
  const text = "const pattern = /x.git/;\n";
  assert.deepEqual(await mentionLines(TS_FILE, { text, name: "git" }), [1]);
});

test("mentionLines does not count a regex name preceded by a dollar sign", async function () {
  const text = "const pattern = /a$git/;\n";
  assert.deepEqual(await mentionLines(TS_FILE, { text, name: "git" }), []);
});

test("mentionLines does not count a regex name followed by a dollar sign", async function () {
  const text = "const pattern = /git$x/;\n";
  assert.deepEqual(await mentionLines(TS_FILE, { text, name: "git" }), []);
});

test("mentionLines does not count a regex name joined to an underscore on either side", async function () {
  const text = "const a = /a_git/;\nconst b = /git_x/;\n";
  assert.deepEqual(await mentionLines(TS_FILE, { text, name: "git" }), []);
});

test("mentionLines does not count a regex name joined to a digit on either side", async function () {
  const text = "const a = /1git/;\nconst b = /git2/;\n";
  assert.deepEqual(await mentionLines(TS_FILE, { text, name: "git" }), []);
});

test("mentionLines does not count a regex name joined to a letter on either side", async function () {
  const text = "const a = /agit/;\nconst b = /gitx/;\n";
  assert.deepEqual(await mentionLines(TS_FILE, { text, name: "git" }), []);
});

test("mentionLines counts a regex name bounded by punctuation on both sides", async function () {
  const text = "const pattern = /(git)|\\.git\\b/;\n";
  assert.deepEqual(await mentionLines(TS_FILE, { text, name: "git" }), [1]);
});

test("mentionLines counts a regex with a word boundary escape before the name", async function () {
  const text = "const r = /\\bapplyDiscount\\b/;\n";
  assert.deepEqual(await mentionLines(TS_FILE, { text, name: "applyDiscount" }), [1]);
});

test("mentionCountOutsideComments counts identifier and string mentions but not comment ones", async function () {
  const text = "// parse\nimport { parse } from \"./other.ts\";\nexport const total = parse(\"y\") + a[\"parse\"](\"x\");\n";
  assert.equal(await mentionCountOutsideComments(TS_FILE, { text, name: "parse" }), 3);
});

test("mentionCountOutsideComments is undefined for a file with no grammar", async function () {
  assert.equal(await mentionCountOutsideComments("notes.txt", { text: "parse", name: "parse" }), undefined);
});

test("mentionedOutsideComments is undefined for a file with no grammar", async function () {
  assert.equal(await mentionedOutsideComments("notes.txt", { text: "parse", name: "parse" }), undefined);
});

test("mentionedOutsideComments is false when the name occurs only in a comment", async function () {
  assert.equal(await mentionedOutsideComments(TS_FILE, { text: "// parse\nexport const z = 1;\n", name: "parse" }), false);
});
