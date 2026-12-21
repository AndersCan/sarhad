import assert from "node:assert/strict";
import { changedRows, lineDelta } from "./lines.ts";
import { test } from "node:test";

test("sarhad#112: an emptied text counts its line as removed, a new empty text counts none", () => {
  assert.deepEqual(lineDelta({ before: "x", after: "" }), { added: 0, removed: 1 });
  assert.deepEqual(lineDelta({ before: "", after: "" }), { added: 0, removed: 0 });
  assert.deepEqual(lineDelta({ before: "", after: "a\n" }), { added: 1, removed: 0 });
});

test("sarhad#93: two edits 2000 lines apart in a 2001-line text count as two lines", () => {
  const old = Array.from({ length: 2001 }, (_, index) => `line ${index}`);
  const now = [...old];
  now[0] = "first changed";
  now[2000] = "last changed";
  assert.deepEqual(lineDelta({ before: old.join("\n"), after: now.join("\n") }), { added: 2, removed: 2 });
});

test("a middle of matchable lines exactly at the cell cap is still diffed exactly", () => {
  const old = Array.from({ length: 2000 }, (_, index) => `line ${index}`);
  const reversed = [...old].reverse();
  // 2000 x 2000 lines that all appear on both sides is exactly the cap: one line is kept.
  assert.deepEqual(lineDelta({ before: old.join("\n"), after: reversed.join("\n") }), { added: 1999, removed: 1999 });
});

test("sarhad#1828: changedRows names the rows an edit touched, and an edit between equal lines names only its own", () => {
  assert.deepEqual(changedRows({ before: "a\nb\nc\n", after: "a\nb\nc\n// x\n" }), { before: [], after: [3] });
  assert.deepEqual(changedRows({ before: "a\nb\nc\nd\n", after: "a\nX\nc\nY\n" }), { before: [1, 3], after: [1, 3] });
  assert.deepEqual(changedRows({ before: "a\n", after: "" }), { before: [0], after: [] });
});

test("sarhad#1828: past the cell cap, an unchanged line in the middle is no changed row", () => {
  // 2100 distinct lines: the middle is over the cap, so no table is built.
  const old = Array.from({ length: 2100 }, (_, index) => `// line ${index}`);
  old[0] = "// first";
  old[999] = "// banner"; // unchanged, in the middle
  old[2099] = "// last";
  const now = [...old];
  now[0] = "// first edited";
  now[2099] = "// last edited";
  assert.deepEqual(changedRows({ before: old.join("\n"), after: now.join("\n") }), { before: [0, 2099], after: [0, 2099] });
});
