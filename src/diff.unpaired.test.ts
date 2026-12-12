import { test } from "node:test";
import assert from "node:assert/strict";
import { diffChanges } from "./diff.ts";

test("sarhad#137: a created comment-only file with no git pairing is one added whole-file row", async () => {
  const changes = await diffChanges([{ file: "lib/note.ts", before: null, after: "// zzz\n// different\n" }]);
  assert.equal(changes.length, 1);
  assert.equal(changes[0].type, "added");
  assert.equal(changes[0].path, "<file>");
  assert.equal(changes[0].file, "lib/note.ts");
});

test("sarhad#137: a deleted comment-only file is one deleted whole-file row", async () => {
  const changes = await diffChanges([{ file: "src/note.ts", before: "// a\n// b\n", after: null }]);
  assert.equal(changes.length, 1);
  assert.equal(changes[0].type, "deleted");
  assert.equal(changes[0].path, "<file>");
  assert.equal(changes[0].file, "src/note.ts");
});

test("sarhad#137: a git-paired comment-only file with no before text stays no row", async () => {
  const changes = await diffChanges([{ file: "lib/note.ts", oldFile: "src/note.ts", before: null, after: "// a note\n" }]);
  assert.deepEqual(changes, []);
});
