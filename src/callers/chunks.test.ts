import { callerScope, packCallers } from "./chunks.ts";
import type { Chunk, Unit } from "../split/pack.ts";
import assert from "node:assert/strict";
import { test } from "node:test";

interface UnitOptions {
  tokens: number;
  entities: string[];
}

function unit(file: string, options: UnitOptions): Unit {
  return { file, rows: [{ text: "  run();", line: 1 }], tokens: options.tokens, entities: options.entities };
}

function chunkOf(units: Unit[]): Chunk {
  return { id: 1, tokens: units.reduce((sum, one) => sum + one.tokens, 0), units };
}

test("packCallers packs a unit that fits exactly at the budget into the same chunk", function () {
  const a = unit("src/a.ts", { tokens: 60, entities: ["one"] });
  const b = unit("src/b.ts", { tokens: 40, entities: ["two"] });
  assert.deepEqual(packCallers([a, b], { budget: 100 }), [{ id: 1, tokens: 100, units: [a, b] }]);
});

test("packCallers starts a new chunk when a unit would go one token over the budget", function () {
  const a = unit("src/a.ts", { tokens: 60, entities: ["one"] });
  const b = unit("src/b.ts", { tokens: 41, entities: ["two"] });
  assert.deepEqual(packCallers([a, b], { budget: 100 }), [
    { id: 1, tokens: 60, units: [a] },
    { id: 2, tokens: 41, units: [b] },
  ]);
});

test("packCallers gives a unit larger than the budget a chunk of its own", function () {
  const big = unit("src/big.ts", { tokens: 150, entities: ["big"] });
  const small = unit("src/small.ts", { tokens: 5, entities: ["small"] });
  assert.deepEqual(packCallers([big, small], { budget: 100 }), [
    { id: 1, tokens: 150, units: [big] },
    { id: 2, tokens: 5, units: [small] },
  ]);
});

test("packCallers does not join an oversized unit with the unit before it", function () {
  const first = unit("src/a.ts", { tokens: 1, entities: ["one"] });
  const big = unit("src/big.ts", { tokens: 150, entities: ["big"] });
  assert.deepEqual(packCallers([first, big], { budget: 100 }), [
    { id: 1, tokens: 1, units: [first] },
    { id: 2, tokens: 150, units: [big] },
  ]);
});

test("packCallers keeps a tokens total that grows across several joins", function () {
  const units = [unit("src/a.ts", { tokens: 10, entities: ["a"] }), unit("src/b.ts", { tokens: 20, entities: ["b"] }), unit("src/c.ts", { tokens: 30, entities: ["c"] })];
  assert.deepEqual(packCallers(units, { budget: 1000 }), [{ id: 1, tokens: 60, units }]);
});

test("packCallers returns chunks numbered from 1 in order", function () {
  const units = [unit("src/a.ts", { tokens: 60, entities: ["a"] }), unit("src/b.ts", { tokens: 60, entities: ["b"] }), unit("src/c.ts", { tokens: 60, entities: ["c"] })];
  const chunks = packCallers(units, { budget: 100 });
  assert.deepEqual(
    chunks.map((chunk) => chunk.id),
    [1, 2, 3],
  );
  assert.deepEqual(
    chunks.map((chunk) => chunk.units),
    units.map((one) => [one]),
  );
});

test("packCallers never leaves a chunk tiered, and drops no unit", function () {
  const first = { ...unit("src/h.ts", { tokens: 10, entities: ["one"] }), tier: "high" as const };
  const second = { ...unit("src/h.ts", { tokens: 10, entities: ["two"] }), tier: "high" as const };
  const chunks = packCallers([first, second], { budget: 100 });
  assert.deepEqual(chunks, [{ id: 1, tokens: 20, units: [first, second] }]);
  assert.equal("tier" in chunks[0], false);
});

test("packCallers with a zero budget gives each unit its own chunk", function () {
  const a = unit("src/a.ts", { tokens: 1, entities: ["a"] });
  const b = unit("src/b.ts", { tokens: 1, entities: ["b"] });
  assert.deepEqual(packCallers([a, b], { budget: 0 }), [
    { id: 1, tokens: 1, units: [a] },
    { id: 2, tokens: 1, units: [b] },
  ]);
});

test("callerScope lists files in the order they first appear", function () {
  const chunk = chunkOf([
    unit("src/b.ts", { tokens: 10, entities: ["load"] }),
    unit("src/a.ts", { tokens: 10, entities: ["save"] }),
    unit("src/b.ts", { tokens: 10, entities: ["parse"] }),
  ]);
  assert.deepEqual(Object.keys(callerScope(chunk)), ["src/b.ts", "src/a.ts"]);
});

test("callerScope keeps the names of each file in unit order", function () {
  const chunk = chunkOf([unit("src/x.ts", { tokens: 10, entities: ["zeta"] }), unit("src/x.ts", { tokens: 10, entities: ["alpha", "mid"] })]);
  assert.deepEqual(callerScope(chunk), { "src/x.ts": { edit: ["zeta", "alpha", "mid"] } });
});

test("callerScope cuts a name at its first '::' only", function () {
  const chunk = chunkOf([unit("src/c.ts", { tokens: 10, entities: ["Outer::Inner::leaf", "plain", "describe A::b > test c"] })]);
  assert.deepEqual(callerScope(chunk), { "src/c.ts": { edit: ["Outer", "plain", "describe A"] } });
});

test("packCallers keeps a file's <top-level> units in one chunk, so no two chunks name it", function () {
  const first = unit("src/a.ts", { tokens: 40, entities: ["<top-level>"] });
  const middle = unit("src/a.ts", { tokens: 60, entities: ["one"] });
  const second = unit("src/a.ts", { tokens: 40, entities: ["<top-level>"] });
  assert.deepEqual(packCallers([first, middle, second], { budget: 100 }), [
    { id: 1, tokens: 80, units: [first, second] },
    { id: 2, tokens: 60, units: [middle] },
  ]);
});

test("packCallers keeps the order given inside a chunk when <top-level> units join from further down", function () {
  const first = unit("src/a.ts", { tokens: 10, entities: ["<top-level>"] });
  const middle = unit("src/a.ts", { tokens: 10, entities: ["one"] });
  const second = unit("src/a.ts", { tokens: 10, entities: ["<top-level>"] });
  assert.deepEqual(packCallers([first, middle, second], { budget: 100 }), [{ id: 1, tokens: 30, units: [first, middle, second] }]);
});

test("packCallers gives <top-level> units over the budget together a chunk of their own", function () {
  const before = unit("src/a.ts", { tokens: 10, entities: ["one"] });
  const first = unit("src/b.ts", { tokens: 60, entities: ["<top-level>"] });
  const second = unit("src/b.ts", { tokens: 60, entities: ["<top-level>"] });
  const after = unit("src/c.ts", { tokens: 10, entities: ["two"] });
  assert.deepEqual(packCallers([before, first, second, after], { budget: 100 }), [
    { id: 1, tokens: 10, units: [before] },
    { id: 2, tokens: 120, units: [first, second] },
    { id: 3, tokens: 10, units: [after] },
  ]);
});

test("packCallers may put the <top-level> units of two files in two chunks", function () {
  const a = unit("src/a.ts", { tokens: 60, entities: ["<top-level>"] });
  const b = unit("src/b.ts", { tokens: 60, entities: ["<top-level>"] });
  assert.deepEqual(packCallers([a, b], { budget: 100 }), [
    { id: 1, tokens: 60, units: [a] },
    { id: 2, tokens: 60, units: [b] },
  ]);
});

test("callerScope lists a name once per file, even across units", function () {
  const chunk = chunkOf([
    unit("src/s.ts", { tokens: 10, entities: ["Options::a", "load"] }),
    unit("src/s.ts", { tokens: 10, entities: ["Options::b"] }),
    unit("src/s.ts", { tokens: 10, entities: ["load"] }),
  ]);
  assert.deepEqual(callerScope(chunk), { "src/s.ts": { edit: ["Options", "load"] } });
});

test("callerScope names <top-level> like any entity, in each file whose units hold it", function () {
  const chunk = chunkOf([
    unit("src/main.ts", { tokens: 10, entities: ["<top-level>", "run"] }),
    unit("src/index.ts", { tokens: 10, entities: ["<top-level>"] }),
  ]);
  assert.deepEqual(callerScope(chunk), {
    "src/main.ts": { edit: ["<top-level>", "run"] },
    "src/index.ts": { edit: ["<top-level>"] },
  });
});

test("callerScope of a chunk with no units is empty", function () {
  assert.deepEqual(callerScope(chunkOf([])), {});
});

test("callerScope writes only edit, for every file", function () {
  const chunk = chunkOf([unit("src/a.ts", { tokens: 10, entities: ["run"] }), unit("src/b.ts", { tokens: 10, entities: ["<top-level>"] })]);
  assert.deepEqual(callerScope(chunk), {
    "src/a.ts": { edit: ["run"] },
    "src/b.ts": { edit: ["<top-level>"] },
  });
});
