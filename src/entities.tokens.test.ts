import assert from "node:assert/strict";
import { diffChanges } from "./diff.ts";
import { extract } from "./entities.ts";
import { test } from "node:test";

interface EditOptions { file: string; before: string; after: string }

/** The change types one edit produces, in the order diffChanges reports them. */
async function typesOf(options: EditOptions): Promise<string[]> {
  const changes = await diffChanges([options]);
  return changes.map((change) => change.type);
}

/** The number of statements a TypeScript text's top level holds. */
async function statementCount(text: string): Promise<number | undefined> {
  const entities = await extract("a.ts", text);
  const top = entities?.find((entity) => entity.path === "<top-level>");
  return top?.parts?.statements.units?.length;
}

/** The names of the changes that are more than formatting. */
async function editedNames(options: EditOptions): Promise<string[]> {
  const changes = await diffChanges([options]);
  const edited = changes.filter((change) => change.type !== "cosmetic");
  return edited.map((change) => change.name);
}

for (const file of ["a.ts", "a.py", "a.zig"]) {
  test(`an empty or blank ${file} has no entities`, async () => {
    assert.deepEqual(await extract(file, ""), []);
    assert.deepEqual(await extract(file, "\n\n"), []);
  });
}

test("a Python statement dedented out of its if block is a real change, not cosmetic", async () => {
  const before = "def a(x):\n    if x:\n        b()\n        c()\n";
  const after = "def a(x):\n    if x:\n        b()\n    c()\n";
  const types = await typesOf({ file: "a.py", before, after });
  assert.deepEqual(types, ["modified"]);
});

test("re-indenting Python from 4 to 2 spaces is cosmetic", async () => {
  const before = "def a(x):\n    if x:\n        return b(x)\n    return c\n";
  const after = "def a(x):\n  if x:\n    return b(x)\n  return c\n";
  assert.deepEqual(await typesOf({ file: "a.py", before, after }), ["cosmetic"]);
});

test("breaking a Python line with a backslash is cosmetic", async () => {
  assert.deepEqual(await typesOf({ file: "a.py", before: "x = a + b\n", after: "x = a + \\\n    b\n" }), ["cosmetic"]);
});

test("a comment or blank line added to Python or TypeScript is cosmetic", async () => {
  const python = "def a(x):\n    return x\n";
  assert.deepEqual(await typesOf({ file: "a.py", before: python, after: "\n\ndef a(x):\n    # inline\n    return x\n" }), ["cosmetic"]);
  const typescript = "export function a(x: number) {\n  return x;\n}\n";
  assert.deepEqual(await typesOf({ file: "a.ts", before: typescript, after: "\n\nexport function a(x: number) {\n  // inline\n  return x;\n}\n" }), ["cosmetic"]);
});

test("re-indenting TypeScript is cosmetic", async () => {
  const before = "export function a(x: number) {\n    if (x) {\n        return 1;\n    }\n    return 2;\n}\n";
  const after = "export function a(x: number) {\n  if (x) {\n    return 1;\n  }\n  return 2;\n}\n";
  assert.deepEqual(await typesOf({ file: "a.ts", before, after }), ["cosmetic"]);
});

test("an edit to the text around an escape in a Python string is not cosmetic", async () => {
  const before = 'def a():\n    return "abc\\n def"\n';
  const after = 'def a():\n    return "XYZ\\n def"\n';
  const types = await typesOf({ file: "a.py", before, after });
  assert.deepEqual(types, ["modified"]);
});

test("an edit to the second of two declarators is that declarator's change, not a top-level one", async () => {
  const before = "export const a = 1, b = 2;\n";
  const after = "export const a = 1, b = 3;\n";
  assert.deepEqual(await editedNames({ file: "a.ts", before, after }), ["b"]);
});

test("an edit to the second of two functions on one line is that function's change, not a top-level one", async () => {
  const before = "export function a() { return 1; } export function b() { return 2; }\n";
  const after = "export function a() { return 1; } export function b() { return 3; }\n";
  assert.deepEqual(await editedNames({ file: "a.ts", before, after }), ["b"]);
});

test("conflict markers of 8 characters are masked, so a statement after one is a statement unit", async () => {
  const text = "<<<<<<<< HEAD\nconst a = 1;\n========\nconst b = 2;\n>>>>>>>> side\n";
  assert.equal(await statementCount(text), 2);
});

test("conflict markers of 7 characters are still masked", async () => {
  const text = "<<<<<<< HEAD\nconst a = 1;\n=======\nconst b = 2;\n>>>>>>> side\n";
  assert.equal(await statementCount(text), 2);
});

test("a ======== line with text on it is not a conflict marker", async () => {
  const text = "const a = 1;\n======== not a marker\nconst b = 2;\n";
  assert.equal(await statementCount(text), 1);
});
