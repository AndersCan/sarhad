import { cutUnit, type Row, unitOf } from "./pack.ts";
import assert from "node:assert/strict";
import { test } from "node:test";

function threeFunctions(): { rows: Row[]; spans: Record<string, { start: number; end: number }> } {
  const bodies = ["a", "b", "c"].flatMap((name) => [
    `export function ${name}(x: number): number {`,
    ...Array.from({ length: 8 }, (_, index) => `  x = x + ${index}`),
    "  return x",
    "}",
  ]);
  const rows: Row[] = [{ text: `@@ -0,0 +1,${bodies.length} @@` }, ...bodies.map((text, index) => ({ text: `+${text}`, line: index + 1 }))];
  return { rows, spans: { a: { start: 1, end: 11 }, b: { start: 12, end: 22 }, c: { start: 23, end: 33 } } };
}

test("parts: a hunk over the budget is cut at entity starts, not inside a function that fits", () => {
  const { rows, spans } = threeFunctions();
  const unit = unitOf({ file: "src/new.ts", rows, entities: ["a", "b", "c"], spans });
  const parts = cutUnit(unit, { budget: 250 });
  assert.ok(parts.length > 1, "the hunk is cut");
  for (const [name, span] of Object.entries(spans)) {
    const holding = parts.filter((part) => part.rows.some((row) => row.line === span.start));
    assert.equal(holding.length, 1, `${name} starts in one part`);
    assert.ok(holding[0].rows.some((row) => row.line === span.end), `${name} ends in the part it starts in`);
  }
});

test("parts: an entity over the budget alone is still cut inside", () => {
  const { rows, spans } = threeFunctions();
  const unit = unitOf({ file: "src/new.ts", rows, entities: ["a", "b", "c"], spans });
  const parts = cutUnit(unit, { budget: 60 });
  assert.ok(parts.length > 3, "functions split further when one does not fit whole");
  for (const part of parts) assert.ok(part.rows.length > 0);
});
