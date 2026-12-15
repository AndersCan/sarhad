import assert from "node:assert/strict";
import { test } from "node:test";
import { solutionReferences } from "./typescript.ts";

test("a trailing comma followed by a line comment still reads as a solution tsconfig", () => {
  const text = `{
  "files": [],
  "references": [{ "path": "./a" },  // app
  ]
}`;
  assert.deepEqual(solutionReferences(text), ["./a"]);
});

test("a trailing comma followed by a block comment still reads as a solution tsconfig", () => {
  const text = `{ "files": [], "references": [{ "path": "./a" }, /* app */ ] }`;
  assert.deepEqual(solutionReferences(text), ["./a"]);
});

test("a JSON document that is null has no solution references", () => {
  assert.equal(solutionReferences("null"), undefined);
});
