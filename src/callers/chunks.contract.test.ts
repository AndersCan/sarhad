import { callerScope, packCallers } from "./chunks.ts";
import type { Chunk, Tier, Unit } from "../split/pack.ts";
import assert from "node:assert/strict";
import { test } from "node:test";

interface UnitOptions {
  tokens: number;
  entities: string[];
  tier?: Tier;
}

function unit(file: string, options: UnitOptions): Unit {
  return {
    file,
    rows: [{ text: "  run();", line: 1 }],
    tokens: options.tokens,
    entities: options.entities,
    ...(options.tier ? { tier: options.tier } : {}),
  };
}

function chunkOf(units: Unit[]): Chunk {
  return { id: 1, tokens: units.reduce((sum, one) => sum + one.tokens, 0), units };
}

test("packCallers with no units gives no chunks", function () {
  assert.deepEqual(packCallers([], { budget: 100 }), []);
});

test("packCallers joins a unit to the last chunk while the tokens stay within the budget", function () {
  const a = unit("src/a.ts", { tokens: 40, entities: ["one"] });
  const b = unit("src/b.ts", { tokens: 25, entities: ["two"] });
  const c = unit("src/c.ts", { tokens: 30, entities: ["three"] });
  assert.deepEqual(packCallers([a, b, c], { budget: 100 }), [{ id: 1, tokens: 95, units: [a, b, c] }]);
});

test("packCallers joins a unit that brings the chunk exactly to the budget", function () {
  const a = unit("src/a.ts", { tokens: 60, entities: ["one"] });
  const b = unit("src/b.ts", { tokens: 40, entities: ["two"] });
  assert.deepEqual(packCallers([a, b], { budget: 100 }), [{ id: 1, tokens: 100, units: [a, b] }]);
});

test("packCallers starts a new chunk when the unit would take the chunk one token over the budget", function () {
  const a = unit("src/a.ts", { tokens: 60, entities: ["one"] });
  const b = unit("src/b.ts", { tokens: 41, entities: ["two"] });
  assert.deepEqual(packCallers([a, b], { budget: 100 }), [
    { id: 1, tokens: 60, units: [a] },
    { id: 2, tokens: 41, units: [b] },
  ]);
});

test("packCallers joins only the last chunk, never an earlier one", function () {
  const a = unit("src/a.ts", { tokens: 50, entities: ["one"] });
  const b = unit("src/b.ts", { tokens: 60, entities: ["two"] });
  const c = unit("src/c.ts", { tokens: 10, entities: ["three"] });
  // c would fit in the first chunk (50 + 10), but only the last chunk is joined.
  assert.deepEqual(packCallers([a, b, c], { budget: 100 }), [
    { id: 1, tokens: 50, units: [a] },
    { id: 2, tokens: 70, units: [b, c] },
  ]);
});

test("packCallers keeps the units' order across and within chunks", function () {
  const a = unit("src/a.ts", { tokens: 30, entities: ["one"] });
  const b = unit("src/b.ts", { tokens: 30, entities: ["two"] });
  const c = unit("src/c.ts", { tokens: 30, entities: ["three"] });
  const fourth = unit("src/d.ts", { tokens: 30, entities: ["four"] });
  assert.deepEqual(packCallers([a, b, c, fourth], { budget: 70 }), [
    { id: 1, tokens: 60, units: [a, b] },
    { id: 2, tokens: 60, units: [c, fourth] },
  ]);
});

test("packCallers puts a unit over the budget in a chunk of its own, and the next unit starts another", function () {
  const a = unit("src/a.ts", { tokens: 20, entities: ["one"] });
  const big = unit("src/big.ts", { tokens: 150, entities: ["two"] });
  const b = unit("src/b.ts", { tokens: 20, entities: ["three"] });
  assert.deepEqual(packCallers([a, big, b], { budget: 100 }), [
    { id: 1, tokens: 20, units: [a] },
    { id: 2, tokens: 150, units: [big] },
    { id: 3, tokens: 20, units: [b] },
  ]);
});

test("packCallers numbers chunks 1, 2, ... in order", function () {
  const units = ["one", "two", "three", "four"].map((entity) => unit("src/a.ts", { tokens: 60, entities: [entity] }));
  assert.deepEqual(
    packCallers(units, { budget: 100 }),
    units.map((one, index) => ({ id: index + 1, tokens: 60, units: [one] })),
  );
});

test("packCallers gives each chunk the sum of its units' tokens", function () {
  const x = unit("src/x.ts", { tokens: 7, entities: ["one"] });
  const y = unit("src/y.ts", { tokens: 11, entities: ["two"] });
  const z = unit("src/z.ts", { tokens: 13, entities: ["three"] });
  assert.deepEqual(packCallers([x, y, z], { budget: 25 }), [
    { id: 1, tokens: 18, units: [x, y] },
    { id: 2, tokens: 13, units: [z] },
  ]);
});

test("packCallers chunks carry no tier, even when their units are tiered", function () {
  const first = unit("src/h.ts", { tokens: 10, entities: ["one"], tier: "high" });
  const second = unit("src/h.ts", { tokens: 10, entities: ["two"], tier: "high" });
  assert.deepEqual(packCallers([first, second], { budget: 100 }), [{ id: 1, tokens: 20, units: [first, second] }]);
});

test("callerScope keys each file its units name, in order of first appearance, names in unit order", function () {
  const chunk = chunkOf([
    unit("src/b.ts", { tokens: 10, entities: ["load"] }),
    unit("src/a.ts", { tokens: 10, entities: ["save"] }),
    unit("src/b.ts", { tokens: 10, entities: ["parse"] }),
  ]);
  assert.deepEqual(Object.entries(callerScope(chunk)), [
    ["src/b.ts", { edit: ["load", "parse"] }],
    ["src/a.ts", { edit: ["save"] }],
  ]);
});

test("callerScope takes each name as the text before its first '::'", function () {
  const chunk = chunkOf([
    unit("src/config.ts", { tokens: 10, entities: ["Options::strict"] }),
    unit("src/config.ts", { tokens: 10, entities: ["Outer::Inner::leaf"] }),
    unit("src/config.ts", { tokens: 10, entities: ["describe A::b > test c"] }),
    unit("src/config.ts", { tokens: 10, entities: ["helper"] }),
  ]);
  assert.deepEqual(callerScope(chunk), { "src/config.ts": { edit: ["Options", "Outer", "describe A", "helper"] } });
});

test("callerScope lists each name once", function () {
  const chunk = chunkOf([
    unit("src/store.ts", { tokens: 10, entities: ["Options::a"] }),
    unit("src/store.ts", { tokens: 10, entities: ["Options::b"] }),
    unit("src/store.ts", { tokens: 10, entities: ["load"] }),
    unit("src/store.ts", { tokens: 10, entities: ["Options::c"] }),
  ]);
  assert.deepEqual(callerScope(chunk), { "src/store.ts": { edit: ["Options", "load"] } });
});

test("callerScope names <top-level> once, in unit order", function () {
  const chunk = chunkOf([
    unit("src/main.ts", { tokens: 10, entities: ["<top-level>"] }),
    unit("src/main.ts", { tokens: 10, entities: ["run"] }),
    unit("src/main.ts", { tokens: 10, entities: ["<top-level>"] }),
  ]);
  assert.deepEqual(callerScope(chunk), { "src/main.ts": { edit: ["<top-level>", "run"] } });
});

test("callerScope gives a file whose units name only <top-level> that one name", function () {
  const chunk = chunkOf([
    unit("src/index.ts", { tokens: 10, entities: ["<top-level>"] }),
    unit("src/app.ts", { tokens: 10, entities: ["boot"] }),
  ]);
  assert.deepEqual(callerScope(chunk), {
    "src/index.ts": { edit: ["<top-level>"] },
    "src/app.ts": { edit: ["boot"] },
  });
});

test("callerScope lists a file's names in unit order, not sorted", function () {
  const chunk = chunkOf([
    unit("src/x.ts", { tokens: 10, entities: ["zeta"] }),
    unit("src/x.ts", { tokens: 10, entities: ["alpha"] }),
    unit("src/x.ts", { tokens: 10, entities: ["mid"] }),
  ]);
  assert.deepEqual(callerScope(chunk), { "src/x.ts": { edit: ["zeta", "alpha", "mid"] } });
});

test("callerScope writes only edit, never any or add", function () {
  const chunk = chunkOf([unit("src/a.ts", { tokens: 10, entities: ["run"] })]);
  assert.deepEqual(callerScope(chunk), { "src/a.ts": { edit: ["run"] } });
});

test("callerScope of a chunk with no units has no keys", function () {
  assert.deepEqual(callerScope(chunkOf([])), {});
});
