import { countRepeats, lineDelta } from "./lines.ts";
import assert from "node:assert/strict";
import { test } from "node:test";

test("a new or gone entity counts every line", () => {
  assert.deepEqual(lineDelta({ after: "a\nb" }), { added: 2, removed: 0 });
  assert.deepEqual(lineDelta({ before: "a\nb\nc" }), { added: 0, removed: 3 });
});

test("one text a prefix of the other: only the extra lines count", () => {
  assert.deepEqual(lineDelta({ before: "a\nb", after: "a\nb\nc" }), { added: 1, removed: 0 });
  assert.deepEqual(lineDelta({ before: "a\nb\nc", after: "a\nb" }), { added: 0, removed: 1 });
  assert.deepEqual(lineDelta({ before: "a\na", after: "a\na\na" }), { added: 1, removed: 0 });
});

test("lines kept in the middle are not counted", () => {
  assert.deepEqual(lineDelta({ before: "a\nx\nb\ny\nc", after: "a\nb\nz\nc" }), { added: 1, removed: 2 });
  assert.deepEqual(lineDelta({ before: "a\nb", after: "a\nb" }), { added: 0, removed: 0 });
});

test("a middle past the cell cap counts as replaced whole", () => {
  const old = Array.from({ length: 2001 }, (_, index) => `line ${index}`);
  const reversed = [...old].reverse(); // every line kept in order would be one line, so the cap applies
  assert.deepEqual(lineDelta({ before: old.join("\n"), after: reversed.join("\n") }), { added: 2001, removed: 2001 });
  const now = [...old];
  now[0] = "first changed";
  now[2000] = "last changed";
  const small = old.slice(0, 2000);
  const smallNow = now.slice(0, 2000);
  smallNow[1999] = "last changed"; // exactly at the cap: still an exact diff
  assert.deepEqual(lineDelta({ before: small.join("\n"), after: smallNow.join("\n") }), { added: 2, removed: 2 });
});

test("repeated lines are listed once, with their count", () => {
  const tsc = "new tsc error outside every scope: src/a.ts:3 TS4094";
  assert.deepEqual(countRepeats([tsc, "other", tsc, tsc]), [`${tsc} (×3)`, "other"]);
  assert.deepEqual(countRepeats(["a", "b"]), ["a", "b"]);
});
