import { test } from "node:test";
import assert from "node:assert/strict";
import type { Chunk, Unit } from "../split/pack.ts";
import { chunkScope } from "./scope.ts";

interface UnitOptions {
  entities: string[];
  line?: number;
  extra?: Partial<Unit>;
}

function unit(file: string, options: UnitOptions): Unit {
  const rows = options.line === undefined ? [{ text: "-removed" }] : [{ text: "+added", line: options.line }];
  return { file, rows, tokens: 10, entities: options.entities, ...options.extra };
}

interface ChunkOptions {
  units: Unit[];
}

function chunk(id: number, options: ChunkOptions): Chunk {
  return { id, tokens: 10 * options.units.length, units: options.units };
}

test("chunkScope: a pattern drops only the last trailing #digits", () => {
  const first = chunk(1, { units: [unit("src/a.ts", { entities: [], line: 1 })] });
  const second = chunk(2, { units: [unit("src/a.ts", { entities: ["a#2#3"], line: 2 })] });
  assert.deepEqual(chunkScope(second, { chunks: [first, second] }), {
    "src/a.ts": { edit: ["a#2#3"], add: ["a#2*"] },
  });
});

test("chunkScope: a stem holding a tab gives no pattern", () => {
  const first = chunk(1, { units: [unit("src/a.ts", { entities: [], line: 1 })] });
  const second = chunk(2, { units: [unit("src/a.ts", { entities: ["a\tb#1"], line: 2 })] });
  assert.deepEqual(chunkScope(second, { chunks: [first, second] }), {
    "src/a.ts": { edit: ["a\tb#1"] },
  });
});

test("chunkScope: with match a later chunk's renamed unit adds no old path", () => {
  const first = chunk(1, { units: [unit("src/new.ts", { entities: ["f"], line: 1 })] });
  const second = chunk(2, { units: [
    unit("src/new.ts", { entities: ["h"], line: 2, extra: { renamedFrom: "src/old.ts" } }),
  ] });
  assert.deepEqual(chunkScope(second, { chunks: [first, second], match: true }), {
    "src/new.ts": { edit: ["h"], add: ["h*", "H*"] },
    "src/new.h.test.ts": "any",
  });
});

test("chunkScope: a file held by three chunks gives each owner its own edit and patterns", () => {
  const first = chunk(1, { units: [unit("src/a.ts", { entities: ["one"], line: 1 })] });
  const second = chunk(2, { units: [unit("src/a.ts", { entities: ["two", "two#2"], line: 4 })] });
  const third = chunk(3, { units: [unit("src/a.ts", { entities: ["three"], line: 8 })] });
  const chunks = [first, second, third];
  assert.deepEqual(chunkScope(first, { chunks }), { "src/a.ts": { edit: ["one"], add: true } });
  assert.deepEqual(chunkScope(second, { chunks }), { "src/a.ts": { edit: ["two", "two#2"], add: ["two*"] } });
  assert.deepEqual(chunkScope(third, { chunks }), { "src/a.ts": { edit: ["three"], add: ["three*"] } });
});

test("chunkScope: a scope lists only the files its own units name", () => {
  const first = chunk(1, { units: [unit("src/a.ts", { entities: ["f"], line: 1 })] });
  const second = chunk(2, { units: [unit("src/b.ts", { entities: ["g"], line: 1 }), unit("src/a.ts", { entities: [], line: 3 })] });
  assert.deepEqual(chunkScope(second, { chunks: [first, second] }), { "src/b.ts": "any" });
});
