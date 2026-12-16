import { strict as assert } from "node:assert";
import { test } from "node:test";
import { colourLine, type Paint } from "./colour.ts";

/** Marks each painted span as <format>text</>, so a test can see what got which colour. */
function paint(...[format, text]: Parameters<Paint>): string {
  const formats = [format].flat();
  const name = formats.join("+");
  return `<${name}>${text}</>`;
}

test("a plugin row with one error is red, like the plural form", () => {
  assert.equal(colourLine("tsc: +2 errors  src/a.ts:2 TS2322  (198 ms)", { paint }), "<red>tsc: +2 errors  src/a.ts:2 TS2322  (198 ms)</>");
  assert.equal(colourLine("tsc: +1 error  src/a.ts:2 TS2322  (198 ms)", { paint }), "<red>tsc: +1 error  src/a.ts:2 TS2322  (198 ms)</>");
});

test("a plugin row with zero errors stays dim", () => {
  assert.equal(colourLine("tsc: +0 errors  (12 ms)", { paint }), "<dim>tsc: +0 errors  (12 ms)</>");
});
