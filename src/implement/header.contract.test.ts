import { test } from "node:test";
import assert from "node:assert/strict";
import { extract } from "../entities.ts";
import { commentStart, floorOf } from "./header.ts";

// UNDECIDED: commentStart with options.line below 1 or above lines.length + 1 (the contract never names out-of-range input).

test("commentStart returns options.line when the line directly above is code", () => {
  const lines = ['import { parse } from "yaml";', "const limit = 40;", "export function pack(units: Unit[]) {"];
  assert.deepEqual(commentStart(lines, { line: 3, floor: 2 }), 3);
});

test("commentStart returns options.line when options.line is 1 and there are no lines above it", () => {
  const lines = ["export const first = 1;"];
  assert.deepEqual(commentStart(lines, { line: 1, floor: 0 }), 1);
});

test("commentStart takes line 1 when floor is 0 and line 1 is a // comment", () => {
  const lines = ["// Splits units into chunks.", "export function pack() {}"];
  assert.deepEqual(commentStart(lines, { line: 2, floor: 0 }), 1);
});

test("commentStart takes a /** block from its /** line through its */ line", () => {
  const lines = [
    'import { parse } from "yaml";',
    "/**",
    " * Splits units into chunks.",
    " * @param units the units to pack",
    " */",
    "export function pack(units: Unit[]) {}",
  ];
  assert.deepEqual(commentStart(lines, { line: 6, floor: 1 }), 2);
});

test("commentStart takes a one-line /** */ comment directly above the declaration", () => {
  const lines = ['import { parse } from "yaml";', "/** Packs the units. */", "export function pack() {}"];
  assert.deepEqual(commentStart(lines, { line: 3, floor: 1 }), 2);
});

test("commentStart takes every line of a block up to its /* line, blank lines included", () => {
  const lines = [
    'import { parse } from "yaml";',
    "/*",
    " * first paragraph",
    "",
    " * second paragraph */",
    "export function pack() {}",
  ];
  assert.deepEqual(commentStart(lines, { line: 6, floor: 1 }), 2);
});

test("commentStart stops before a */ line when no /* line is above the floor", () => {
  const lines = [
    "const limit = 40; /* keep",
    "  still open */",
    "export function pack() {}",
  ];
  assert.deepEqual(commentStart(lines, { line: 3, floor: 1 }), 3);
});

test("commentStart returns the topmost line taken when the walk stops before a */ line", () => {
  const lines = [
    "const limit = 40; /* keep",
    "  still open */",
    "// Packs the units.",
    "export function pack() {}",
  ];
  assert.deepEqual(commentStart(lines, { line: 4, floor: 1 }), 3);
});

test("commentStart takes consecutive // lines above the declaration", () => {
  const lines = ['import { parse } from "yaml";', "// Splits the units", "// into chunks.", "export function pack() {}"];
  assert.deepEqual(commentStart(lines, { line: 4, floor: 1 }), 2);
});

test("commentStart takes an indented // line once its leading whitespace is removed", () => {
  const lines = ['import { parse } from "yaml";', "    // indented note", "export function pack() {}"];
  assert.deepEqual(commentStart(lines, { line: 3, floor: 1 }), 2);
});

test("commentStart takes a line whose text starts with /* when it does not end with */", () => {
  const lines = ['import { parse } from "yaml";', "/* the order matters", "export function pack() {}"];
  assert.deepEqual(commentStart(lines, { line: 3, floor: 1 }), 2);
});

test("commentStart takes a line whose text starts with *", () => {
  const lines = ['import { parse } from "yaml";', "  * middle of a note", "export function pack() {}"];
  assert.deepEqual(commentStart(lines, { line: 3, floor: 1 }), 2);
});

test("commentStart takes a line whose text starts with #", () => {
  const lines = ['import { parse } from "yaml";', "# legacy note", "export function pack() {}"];
  assert.deepEqual(commentStart(lines, { line: 3, floor: 1 }), 2);
});

test("commentStart does not take a line where code comes before its // marker", () => {
  const lines = ['import { parse } from "yaml";', "const limit = 40; // max units", "export function pack() {}"];
  assert.deepEqual(commentStart(lines, { line: 3, floor: 1 }), 3);
});

test("commentStart stops at a blank line and returns the line below it", () => {
  const lines = [
    'import { parse } from "yaml";',
    "// detached note",
    "",
    "// Packs the units.",
    "export function pack() {}",
  ];
  assert.deepEqual(commentStart(lines, { line: 5, floor: 1 }), 4);
});

test("commentStart takes no line at or below options.floor", () => {
  const lines = ["// Packs the units.", "// the order matters", "export function pack() {}"];
  assert.deepEqual(commentStart(lines, { line: 3, floor: 2 }), 3);
});

test("commentStart takes the line directly below options.floor when it is a comment", () => {
  const lines = ["const limit = 40;", "// Packs the units.", "export function pack() {}"];
  assert.deepEqual(commentStart(lines, { line: 3, floor: 1 }), 2);
});

test("floorOf is 0 when the only entity starts on startLine", async () => {
  const entities = await extract("a.ts", "export const first = 1;\n");
  assert.ok(entities);
  assert.deepEqual(floorOf(1, { entities }), 0);
});

test("floorOf takes the endLine of a top-level function that ends before startLine", async () => {
  const text = [
    'import { parse } from "yaml";',
    "",
    "export function first(): number {",
    "  return 1;",
    "}",
    "",
    "export function second(): number {",
    "  return 2;",
    "}",
    "",
  ].join("\n");
  const entities = await extract("a.ts", text);
  assert.ok(entities);
  assert.deepEqual(floorOf(7, { entities }), 5);
});

test("floorOf takes the line of a top-level statement that is before startLine", async () => {
  const text = [
    'import { parse } from "yaml";',
    "",
    "export function first(): number {",
    "  return 1;",
    "}",
    "",
    "console.log(first());",
    "",
    "export function second(): number {",
    "  return 2;",
    "}",
    "",
  ].join("\n");
  const entities = await extract("a.ts", text);
  assert.ok(entities);
  assert.deepEqual(floorOf(9, { entities }), 7);
});

test("floorOf ignores a top-level statement line that is at or after startLine", async () => {
  const text = [
    'import { parse } from "yaml";',
    "",
    "export function first(): number {",
    "  return 1;",
    "}",
    "",
    "console.log(first());",
    "",
    "export function second(): number {",
    "  return 2;",
    "}",
    "",
  ].join("\n");
  const entities = await extract("a.ts", text);
  assert.ok(entities);
  assert.deepEqual(floorOf(7, { entities }), 5);
});

test("floorOf does not count a top-level entity whose endLine equals startLine", async () => {
  const text = [
    'import { parse } from "yaml";',
    "export const a = 1; export const b = 2;",
    "",
  ].join("\n");
  const entities = await extract("a.ts", text);
  assert.ok(entities);
  assert.deepEqual(floorOf(2, { entities }), 1);
});

test("floorOf ignores a class member and takes the class closing brace line", async () => {
  const text = [
    "export class Cache {",
    "  private items = new Map<string, number>();",
    "",
    "  get(key: string): number | undefined {",
    "    return this.items.get(key);",
    "  }",
    "}",
    "",
    "export const size = 0;",
    "",
  ].join("\n");
  const entities = await extract("a.ts", text);
  assert.ok(entities);
  assert.deepEqual(floorOf(9, { entities }), 7);
});
