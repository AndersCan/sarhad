import { test } from "node:test";
import assert from "node:assert/strict";
import { type Chunk, type Unit, unitOf } from "../pack.ts";
import { conflictScope, conflictScopeWarnings } from "./scope.ts";

interface UnitOptions {
  file: string;
  claims?: Unit["claims"];
}

interface ChunkOptions {
  id: number;
  units: Unit[];
}

interface EditOptions {
  file: string;
  names: string[];
  add?: boolean;
}

function unit(options: UnitOptions): Unit {
  return unitOf({
    file: options.file,
    rows: [{ text: "line" }],
    entities: [],
    ...(options.claims === undefined ? {} : { claims: options.claims }),
  });
}

function chunk(options: ChunkOptions): Chunk {
  return { id: options.id, tokens: 0, units: options.units };
}

function edit(options: EditOptions): Unit {
  return unit({ file: options.file, claims: { edit: options.names, add: options.add ?? false } });
}

function anyOf(file: string): Unit {
  return unit({ file, claims: "any" });
}

test("conflictScope: a name repeated within one unit is listed once", () => {
  const onlyChunk = chunk({ id: 1, units: [edit({ file: "A.ts", names: ["x", "y", "x"] })] });
  assert.deepStrictEqual(conflictScope(onlyChunk, { chunks: [onlyChunk] }), { "A.ts": { edit: ["x", "y"] } });
});

test("conflictScope: an add-only unit gives { edit: [], add: true }", () => {
  const onlyChunk = chunk({ id: 1, units: [edit({ file: "A.ts", names: [], add: true })] });
  assert.deepStrictEqual(conflictScope(onlyChunk, { chunks: [onlyChunk] }), { "A.ts": { edit: [], add: true } });
});

test("conflictScope: a chunk with no units gets {}", () => {
  const emptyChunk = chunk({ id: 1, units: [] });
  assert.deepStrictEqual(conflictScope(emptyChunk, { chunks: [emptyChunk] }), {});
});

test("conflictScope: a file the chunk does not hold gets no key, even when an earlier chunk does", () => {
  const firstChunk = chunk({ id: 1, units: [edit({ file: "A.ts", names: ["x"] })] });
  const secondChunk = chunk({ id: 2, units: [edit({ file: "B.ts", names: ["y"] })] });
  assert.deepStrictEqual(conflictScope(secondChunk, { chunks: [firstChunk, secondChunk] }), {
    "B.ts": { edit: ["y"] },
  });
});

test("conflictScope: a name withheld in one file does not withhold it in another", () => {
  const firstChunk = chunk({ id: 1, units: [edit({ file: "A.ts", names: ["x"] })] });
  const secondChunk = chunk({
    id: 2,
    units: [edit({ file: "A.ts", names: ["x"] }), edit({ file: "B.ts", names: ["x"] })],
  });
  assert.deepStrictEqual(conflictScope(secondChunk, { chunks: [firstChunk, secondChunk] }), {
    "A.ts": "append",
    "B.ts": { edit: ["x"] },
  });
});

test("conflictScope: a name only a later chunk claims is kept in an earlier chunk", () => {
  const firstChunk = chunk({ id: 1, units: [edit({ file: "A.ts", names: ["x"] })] });
  const secondChunk = chunk({ id: 2, units: [edit({ file: "A.ts", names: ["x", "y"] })] });
  assert.deepStrictEqual(conflictScope(firstChunk, { chunks: [firstChunk, secondChunk] }), {
    "A.ts": { edit: ["x"] },
  });
});

test("conflictScopeWarnings: no chunks gives no lines", () => {
  assert.deepStrictEqual(conflictScopeWarnings([]), []);
});

test("conflictScopeWarnings: a file any-claimed in two chunks names the lower id", () => {
  const firstChunk = chunk({ id: 1, units: [anyOf("A.ts")] });
  const secondChunk = chunk({ id: 2, units: [anyOf("A.ts")] });
  assert.deepStrictEqual(conflictScopeWarnings([firstChunk, secondChunk]), [
    "A.ts is spread over chunks 1, 2; only chunk 1's scope may change it",
  ]);
});
