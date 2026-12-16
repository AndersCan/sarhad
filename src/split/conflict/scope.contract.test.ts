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

test("conflictScope: a file claimed any in this chunk gets any and its edit claims are dropped", () => {
  const firstChunk = chunk({ id: 1, units: [edit({ file: "A.ts", names: ["x"] }), anyOf("A.ts")] });
  const secondChunk = chunk({ id: 2, units: [edit({ file: "A.ts", names: ["y"] })] });
  assert.deepStrictEqual(conflictScope(firstChunk, { chunks: [firstChunk, secondChunk] }), { "A.ts": "any" });
});

test("conflictScope: a later chunk leaves a file out when an earlier chunk claims it any", () => {
  const firstChunk = chunk({ id: 1, units: [anyOf("A.ts")] });
  const secondChunk = chunk({ id: 2, units: [edit({ file: "A.ts", names: ["y"] })] });
  assert.deepStrictEqual(conflictScope(secondChunk, { chunks: [firstChunk, secondChunk] }), {});
});

test("conflictScope: an earlier chunk leaves a file out when a later chunk holds the any claim", () => {
  const firstChunk = chunk({ id: 1, units: [edit({ file: "A.ts", names: ["x"] })] });
  const secondChunk = chunk({ id: 2, units: [anyOf("A.ts")] });
  assert.deepStrictEqual(conflictScope(firstChunk, { chunks: [firstChunk, secondChunk] }), {});
});

test("conflictScope: the first chunk holding an any claim gets any", () => {
  const firstChunk = chunk({ id: 1, units: [edit({ file: "A.ts", names: ["x"] })] });
  const secondChunk = chunk({ id: 2, units: [anyOf("A.ts")] });
  assert.deepStrictEqual(conflictScope(secondChunk, { chunks: [firstChunk, secondChunk] }), { "A.ts": "any" });
});

test("conflictScope: an any claim on one file does not change another file's scope", () => {
  const firstChunk = chunk({ id: 1, units: [anyOf("A.ts"), edit({ file: "B.ts", names: ["x"] })] });
  const secondChunk = chunk({
    id: 2,
    units: [edit({ file: "B.ts", names: ["y"] }), edit({ file: "A.ts", names: ["z"] })],
  });
  assert.deepStrictEqual(conflictScope(secondChunk, { chunks: [firstChunk, secondChunk] }), {
    "B.ts": { edit: ["y"] },
  });
});

test("conflictScope: a name claimed by an earlier chunk is withheld; the rest is { edit } without add", () => {
  const firstChunk = chunk({ id: 1, units: [edit({ file: "A.ts", names: ["x"] })] });
  const secondChunk = chunk({ id: 2, units: [edit({ file: "A.ts", names: ["x", "y"] })] });
  assert.deepStrictEqual(conflictScope(secondChunk, { chunks: [firstChunk, secondChunk] }), {
    "A.ts": { edit: ["y"] },
  });
});

test("conflictScope: add is true when any of this chunk's units of the file claims add", () => {
  const firstChunk = chunk({ id: 1, units: [] });
  const secondChunk = chunk({
    id: 2,
    units: [edit({ file: "A.ts", names: ["y"] }), edit({ file: "A.ts", names: [], add: true })],
  });
  assert.deepStrictEqual(conflictScope(secondChunk, { chunks: [firstChunk, secondChunk] }), {
    "A.ts": { edit: ["y"], add: true },
  });
});

test("conflictScope: add is kept as { edit: [], add: true } when every name is withheld", () => {
  const firstChunk = chunk({ id: 1, units: [edit({ file: "A.ts", names: ["x"] })] });
  const secondChunk = chunk({ id: 2, units: [edit({ file: "A.ts", names: ["x"], add: true })] });
  assert.deepStrictEqual(conflictScope(secondChunk, { chunks: [firstChunk, secondChunk] }), {
    "A.ts": { edit: [], add: true },
  });
});

test("conflictScope: a file with names all withheld and no add gets append", () => {
  const firstChunk = chunk({ id: 1, units: [edit({ file: "A.ts", names: ["x"] })] });
  const secondChunk = chunk({ id: 2, units: [edit({ file: "A.ts", names: ["x"] })] });
  assert.deepStrictEqual(conflictScope(secondChunk, { chunks: [firstChunk, secondChunk] }), { "A.ts": "append" });
});

test("conflictScope: a file whose units claim nothing gets append", () => {
  const firstChunk = chunk({ id: 1, units: [] });
  const secondChunk = chunk({ id: 2, units: [unit({ file: "A.ts" })] });
  assert.deepStrictEqual(conflictScope(secondChunk, { chunks: [firstChunk, secondChunk] }), { "A.ts": "append" });
});

test("conflictScope: a unit without claims adds nothing beside a unit that claims names", () => {
  const firstChunk = chunk({ id: 1, units: [] });
  const secondChunk = chunk({
    id: 2,
    units: [unit({ file: "A.ts" }), edit({ file: "A.ts", names: ["y"] })],
  });
  assert.deepStrictEqual(conflictScope(secondChunk, { chunks: [firstChunk, secondChunk] }), {
    "A.ts": { edit: ["y"] },
  });
});

test("conflictScope: keys follow first naming; names follow first claim and appear once", () => {
  const firstChunk = chunk({ id: 1, units: [] });
  const secondChunk = chunk({
    id: 2,
    units: [
      edit({ file: "B.ts", names: ["b"] }),
      edit({ file: "A.ts", names: ["a"] }),
      edit({ file: "B.ts", names: ["c", "b"] }),
    ],
  });
  assert.deepStrictEqual(Object.entries(conflictScope(secondChunk, { chunks: [firstChunk, secondChunk] })), [
    ["B.ts", { edit: ["b", "c"] }],
    ["A.ts", { edit: ["a"] }],
  ]);
});

test("conflictScope: a chunk whose every file is left out gets {}", () => {
  const firstChunk = chunk({ id: 1, units: [anyOf("A.ts"), anyOf("B.ts")] });
  const secondChunk = chunk({
    id: 2,
    units: [edit({ file: "B.ts", names: ["y"] }), edit({ file: "A.ts", names: ["z"] })],
  });
  assert.deepStrictEqual(conflictScope(secondChunk, { chunks: [firstChunk, secondChunk] }), {});
});

test("conflictScopeWarnings: a file any-claimed and spread over two chunks gets one line", () => {
  const chunkFour = chunk({ id: 4, units: [anyOf("A.ts")] });
  const chunkNine = chunk({ id: 9, units: [edit({ file: "A.ts", names: ["x"] })] });
  assert.deepStrictEqual(conflictScopeWarnings([chunkFour, chunkNine]), [
    "A.ts is spread over chunks 4, 9; only chunk 4's scope may change it",
  ]);
});

test("conflictScopeWarnings: a file spread over three chunks lists all three ids", () => {
  const firstChunk = chunk({ id: 1, units: [anyOf("A.ts")] });
  const secondChunk = chunk({ id: 2, units: [edit({ file: "A.ts", names: ["x"] })] });
  const thirdChunk = chunk({ id: 3, units: [edit({ file: "A.ts", names: ["y"] })] });
  assert.deepStrictEqual(conflictScopeWarnings([firstChunk, secondChunk, thirdChunk]), [
    "A.ts is spread over chunks 1, 2, 3; only chunk 1's scope may change it",
  ]);
});

test("conflictScopeWarnings: lines follow the order the files first appear", () => {
  const firstChunk = chunk({ id: 1, units: [anyOf("A.ts")] });
  const secondChunk = chunk({ id: 2, units: [anyOf("B.ts")] });
  const thirdChunk = chunk({
    id: 3,
    units: [edit({ file: "B.ts", names: ["q"] }), edit({ file: "A.ts", names: ["r"] })],
  });
  assert.deepStrictEqual(conflictScopeWarnings([firstChunk, secondChunk, thirdChunk]), [
    "A.ts is spread over chunks 1, 3; only chunk 1's scope may change it",
    "B.ts is spread over chunks 2, 3; only chunk 2's scope may change it",
  ]);
});

test("conflictScopeWarnings: a file in one chunk gets no line even with an any claim", () => {
  const onlyChunk = chunk({ id: 1, units: [anyOf("A.ts"), edit({ file: "A.ts", names: ["x"] })] });
  assert.deepStrictEqual(conflictScopeWarnings([onlyChunk]), []);
});

test("conflictScopeWarnings: a file spread over two chunks with no any claim gets no line", () => {
  const firstChunk = chunk({ id: 1, units: [edit({ file: "A.ts", names: ["x"] })] });
  const secondChunk = chunk({ id: 2, units: [edit({ file: "A.ts", names: ["y"] })] });
  assert.deepStrictEqual(conflictScopeWarnings([firstChunk, secondChunk]), []);
});
