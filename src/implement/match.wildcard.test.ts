// A wildcard import binds names we cannot list, so it is shown as context whenever the unit is in its file (issue #357).
import { test } from "node:test";
import assert from "node:assert/strict";
import { matchedUnits } from "./match.ts";
import { contextText } from "./context.ts";

const MATCH = [/skeleton-notimplemented/];

function text(...lines: string[]): string {
  return lines.join("\n") + "\n";
}

test("a wildcard import is shown as context for a unit in its file", async () => {
  const file = "src/d.py";
  const source = text("from money import *", "", "def total(n):", "    return Money(n)", "    # skeleton-notimplemented");
  const result = await matchedUnits(file, { text: source, match: MATCH });
  assert.equal(result.units.length, 1);
  const [unit] = result.units;
  const block = contextText(unit, { shown: new Set() });
  assert.ok(block.includes("from money import *"), `expected the wildcard import in context, got:\n${block}`);
});

test("a named import the unit uses is shown as context", async () => {
  const file = "src/d.py";
  const source = text("from money import Money", "", "def total(n):", "    return Money(n)", "    # skeleton-notimplemented");
  const result = await matchedUnits(file, { text: source, match: MATCH });
  assert.equal(result.units.length, 1);
  const [unit] = result.units;
  const block = contextText(unit, { shown: new Set() });
  assert.ok(block.includes("from money import Money"), `expected the named import in context, got:\n${block}`);
});

test("a named import the unit never uses is not shown", async () => {
  const file = "src/e.ts";
  const source = text(
    'import { format } from "./fmt.ts";',
    "",
    "export function total(n: number): number {",
    '  throw new Error("skeleton-notimplemented");',
    "}",
  );
  const result = await matchedUnits(file, { text: source, match: MATCH });
  assert.equal(result.units.length, 1);
  const [unit] = result.units;
  assert.equal(contextText(unit, { shown: new Set() }), "");
});
