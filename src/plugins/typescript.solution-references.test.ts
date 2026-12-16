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

test("a solution tsconfig that starts with a byte order mark still reads as one", () => {
  const text = "\uFEFF{\"files\": [], \"references\": [{\"path\": \"./a\"}]}";
  assert.deepEqual(solutionReferences(text), ["./a"]);
});

test("a solution tsconfig that starts with two byte order marks still reads as one", () => {
  const text = "\uFEFF\uFEFF{\"files\": [], \"references\": [{\"path\": \"./a\"}]}";
  assert.deepEqual(solutionReferences(text), ["./a"]);
});

test("a solution tsconfig that starts with a space then a byte order mark still reads as one", () => {
  const text = " \uFEFF{\"files\": [], \"references\": [{\"path\": \"./a\"}]}";
  assert.deepEqual(solutionReferences(text), ["./a"]);
});

test("a byte order mark between JSON tokens still reads as whitespace", () => {
  const text = "{\"files\": [],\uFEFF \"references\": [{\"path\": \"./a\"}]}";
  assert.deepEqual(solutionReferences(text), ["./a"]);
});

test("a byte order mark inside a string value is kept", () => {
  const text = "{\"files\": [], \"references\": [{\"path\": \"./\uFEFFa\"}]}";
  assert.deepEqual(solutionReferences(text), ["./\uFEFFa"]);
});
