import { type Chunk, cutUnit, type Unit, unitOf } from "./pack.ts";
import assert from "node:assert/strict";
import { chunkScope } from "../implement/scope.ts";
import { test } from "node:test";

test("parts: a part that holds only the last row removing an entity still names it", () => {
  const rows = [
    { text: "@@ -1,3 +1,0 @@" },
    { text: " keep", line: 1 },
    { text: "-line one" },
    { text: "-line two" },
    { text: "-line three" },
  ];
  const unit = unitOf({ file: "a.ts", rows, entities: ["one", "two"], removedRows: { one: { start: 2, end: 2 }, two: { start: 3, end: 4 } } });
  const parts = cutUnit(unit, { budget: 1 });
  const last = parts.find((part) => part.rows.some((row) => row.text === "-line three"));
  assert.ok(last, "a part holds the last removing row");
  const names = last.entities.join(", ");
  assert.ok(last.entities.includes("two"), `part names ${names}`);
});

test("parts: implement on a file with thousands of entities finishes quickly", { timeout: 10_000 }, () => {
  const units: Unit[] = Array.from({ length: 3000 }, (_, index) => {
    const line = index + 1;
    const name = `f${line}`;
    return { file: "many.ts", rows: [{ text: `export function ${name}() {}`, line }], entities: [name], tokens: 10 };
  });
  const chunks: Chunk[] = Array.from({ length: 100 }, (_, index) => ({
    id: index + 1,
    tokens: 300,
    units: units.slice(index * 30, index * 30 + 30),
  }));
  const start = performance.now();
  for (let pass = 0; pass < 3; pass++) {
    for (const chunk of chunks) {
      chunkScope(chunk, { chunks });
      // The running total is checked after each call, so a slow version fails at once rather than after minutes.
      const spent = performance.now() - start;
      const spentMs = Math.round(spent);
      assert.ok(spent < 1000, `${spentMs} ms so far`);
    }
  }
  const firstNames = chunks[0].units.flatMap((unit) => unit.entities);
  assert.deepEqual(chunkScope(chunks[0], { chunks }), { "many.ts": { edit: firstNames, add: true } });
  const middleNames = chunks[49].units.flatMap((unit) => unit.entities);
  assert.deepEqual(chunkScope(chunks[49], { chunks }), { "many.ts": { edit: middleNames, add: middleNames.map((name) => `${name}*`) } });
});
