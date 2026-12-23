import { test } from "node:test";
import assert from "node:assert/strict";
import { diffChanges } from "./diff.ts";

const FUNCTION_SOURCE = "export function a() {\n  const x = 1;\n  return x;\n}\n";

test("an entity of a renamed file is a move when its body changed", async () => {
  const changes = await diffChanges([{ file: "src/mine.ts", oldFile: "src/other.ts", before: FUNCTION_SOURCE, after: FUNCTION_SOURCE.replace("= 1", "= 9") }]);
  assert.equal(changes.length, 1);
  assert.equal(changes[0].type, "moved");
  assert.equal(changes[0].oldFile, "src/other.ts");
  assert.equal(changes[0].oldPath, "a");
});

test("an entity of a renamed file is a move when only a comment changed", async () => {
  const changes = await diffChanges([{ file: "src/mine.ts", oldFile: "src/other.ts", before: FUNCTION_SOURCE, after: FUNCTION_SOURCE.replace("return x;", "return x; // why") }]);
  assert.equal(changes.length, 1);
  assert.equal(changes[0].type, "moved");
  assert.equal(changes[0].oldFile, "src/other.ts");
});

test("a moved file whose old side was comments only still gives one whole-file move", async () => {
  const changes = await diffChanges([{ file: "src/mine.ts", oldFile: "src/other.ts", before: "// note\n", after: "export const a = 1;\n" }]);
  const whole = changes.filter((c) => c.path === "<file>");
  assert.equal(whole.length, 1);
  assert.equal(whole[0].type, "moved");
  assert.equal(whole[0].oldFile, "src/other.ts");
});

test("two same-shape constants moved together pair with their own names", async () => {
  const changes = await diffChanges([
    { file: "src/a.ts", before: "export const foo = 1;\nexport const bar = 1;\n", after: "export const z = 2;\n" },
    { file: "src/b.ts", before: null, after: "export const bar = 1;\nexport const foo = 1;\n" },
  ]);
  const moved = changes.filter((c) => c.file === "src/b.ts");
  assert.equal(moved.length, 2);
  for (const c of moved) {
    assert.equal(c.type, "moved");
    assert.equal(c.oldPath, c.path);
  }
});

test("a rename in one file pairs with the delete in that file, not an unrelated delete elsewhere", async () => {
  const changes = await diffChanges([
    { file: "src/a.ts", before: "export const gone = 1;\nexport const keep = 2;\n", after: "export const keep = 2;\n" },
    { file: "src/b.ts", before: "export const old = 1;\n", after: "export const renamed = 1;\n" },
  ]);
  const renamed = changes.find((c) => c.path === "renamed");
  assert.equal(renamed?.type, "renamed");
  assert.equal(renamed?.oldPath, "old");
  const gone = changes.find((c) => c.path === "gone");
  assert.equal(gone?.type, "deleted");
  assert.equal(gone?.file, "src/a.ts");
});
