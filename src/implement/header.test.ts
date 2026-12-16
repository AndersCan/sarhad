import { test } from "node:test";
import assert from "node:assert/strict";
import { extract } from "../entities.ts";
import { commentStart, floorOf } from "./header.ts";

test("commentStart takes a run of // lines and a block above it, up to the code", () => {
  const lines = ["const limit = 40;", "// Before the block.", "/**", " * Packs.", " */", "export function pack() {}"];
  assert.deepEqual(commentStart(lines, { line: 6, floor: 1 }), 2);
});

test("commentStart takes a block whose */ line has trailing spaces", () => {
  const lines = ["/**", " * Packs the units.", "   */   ", "export function pack() {}"];
  assert.deepEqual(commentStart(lines, { line: 4, floor: 0 }), 1);
});

test("commentStart stops before a block whose /* line is at the floor", () => {
  const lines = ["/*", " * note */", "export function pack() {}"];
  assert.deepEqual(commentStart(lines, { line: 3, floor: 1 }), 3);
});

test("commentStart returns the line when the file has no lines above it", () => {
  assert.deepEqual(commentStart([], { line: 1, floor: 0 }), 1);
});

test("floorOf counts every line of a multi-line top-level statement", async () => {
  const text = ["const table = {", "  a: 1,", "};", "", "export function pack() {}", ""].join("\n");
  const entities = await extract("a.ts", text);
  assert.ok(entities);
  assert.deepEqual(floorOf(5, { entities }), 3);
});

test("floorOf is 0 when the only code above startLine is nested in a class", async () => {
  const text = ["export class Cache {", "  get(): number {", "    return 1;", "  }", "}", "export const size = 0;", ""].join("\n");
  const entities = await extract("a.ts", text);
  assert.ok(entities);
  assert.deepEqual(floorOf(1, { entities }), 0);
});
