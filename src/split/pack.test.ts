import { test } from "node:test";
import assert from "node:assert/strict";
import { cutUnit, lineRange, pack, unitOf, type Row, type Tier, type Unit } from "./pack.ts";

function rowsOf(count: number, text = "x = 1;"): Row[] {
  return Array.from({ length: count }, (_, i) => ({ text, line: i + 1 }));
}

function makeUnit(file: string, count: number, options: { tier?: Tier; entity?: string } = {}): Unit {
  return unitOf({
    file,
    rows: rowsOf(count),
    entities: [options.entity ?? file],
    ...(options.tier ? { tier: options.tier } : {}),
  });
}

test("lineRange skips rows with no line", function () {
  const rows: Row[] = [{ text: "a" }, { text: "b", line: 4 }, { text: "c", line: 2 }, { text: "d" }];
  assert.deepEqual(lineRange({ rows }), { start: 2, end: 4 });
});

test("lineRange is undefined when no row has a line", function () {
  assert.equal(lineRange({ rows: [{ text: "-old" }, { text: "@@ -1 +1 @@" }] }), undefined);
  assert.equal(lineRange({ rows: [] }), undefined);
});

test("cutUnit returns the unit unchanged when it fits the budget", function () {
  const unit = makeUnit("a.ts", 3);
  assert.deepEqual(cutUnit(unit, { budget: unit.tokens }), [unit]);
});

test("cutUnit over budget gives parts that rejoin to the original rows within budget", function () {
  const unit = makeUnit("big.ts", 40);
  const budget = 80;
  assert.ok(unit.tokens > budget);
  const parts = cutUnit(unit, { budget });
  assert.ok(parts.length > 1);
  assert.deepEqual(
    parts.map((part) => part.part),
    parts.map((_, index) => ({ index: index + 1, count: parts.length })),
  );
  assert.deepEqual(parts.flatMap((part) => part.rows), unit.rows);
  for (const part of parts) assert.ok(part.tokens <= budget, `part tokens ${part.tokens} over ${budget}`);
});

test("pack orders chunks high, mid, low, then untiered and never mixes tiers", function () {
  const units = [
    makeUnit("u.ts", 2),
    makeUnit("l.ts", 2, { tier: "low" }),
    makeUnit("m.ts", 2, { tier: "mid" }),
    makeUnit("h.ts", 2, { tier: "high" }),
  ];
  const chunks = pack(units, { budget: 100000 });
  assert.deepEqual(
    chunks.map((chunk) => chunk.tier),
    ["high", "mid", "low", undefined],
  );
  for (const chunk of chunks) {
    for (const unit of chunk.units) assert.equal(unit.tier, chunk.tier);
  }
});

test("a file that fits stays in one chunk", function () {
  const units = [makeUnit("a.ts", 2), makeUnit("a.ts", 2, { entity: "second" }), makeUnit("a.ts", 2, { entity: "third" })];
  const chunks = pack(units, { budget: 100000 });
  assert.equal(chunks.length, 1);
  assert.deepEqual(chunks[0].units.map((unit) => unit.file), ["a.ts", "a.ts", "a.ts"]);
});

test("a file bigger than the budget splits across chunks in unit order", function () {
  const units = ["one", "two", "three", "four", "five"].map((entity) => makeUnit("big.ts", 8, { entity }));
  const budget = units[0].tokens * 2 + 1;
  const chunks = pack(units, { budget });
  assert.ok(chunks.length > 1);
  const order = chunks.flatMap((chunk) => chunk.units.map((unit) => unit.entities[0]));
  assert.deepEqual(order, ["one", "two", "three", "four", "five"]);
});

test("a small file fills an earlier chunk that has room (first fit)", function () {
  const big = makeUnit("big.ts", 10, { entity: "b1" });
  const bigTwo = makeUnit("big.ts", 10, { entity: "b2" });
  const small = makeUnit("small.ts", 1);
  const budget = big.tokens + small.tokens;
  assert.ok(bigTwo.tokens > small.tokens);
  const chunks = pack([big, bigTwo, small], { budget });
  assert.equal(chunks.length, 2);
  assert.deepEqual(chunks[0].units.map((unit) => unit.file), ["big.ts", "small.ts"]);
});

test("every chunk's tokens is the sum of its units and within budget, and ids run 1..n", function () {
  const units = [
    makeUnit("a.ts", 12),
    makeUnit("b.ts", 3, { tier: "high" }),
    makeUnit("c.ts", 30, { tier: "low" }),
    makeUnit("d.ts", 1, { tier: "mid" }),
    makeUnit("e.ts", 7),
  ];
  const budget = 120;
  const chunks = pack(units, { budget });
  chunks.forEach((chunk, index) => {
    assert.equal(chunk.id, index + 1);
    assert.equal(chunk.tokens, chunk.units.reduce((total, unit) => total + unit.tokens, 0));
    assert.ok(chunk.tokens <= budget, `chunk ${chunk.id} tokens ${chunk.tokens} over ${budget}`);
  });
});

test("lineRange: a unit of 300k rows does not overflow the stack", () => {
  const rows = Array.from({ length: 300_000 }, (_, index) => ({ text: "x", line: index + 1 }));
  assert.deepEqual(lineRange({ rows }), { start: 1, end: 300_000 });
});

test("cutUnit: a part names only the entities whose lines it shows", () => {
  const rows = Array.from({ length: 40 }, (_, index) => ({ text: `line ${index + 1} with some words in it`, line: index + 1 }));
  const unit = unitOf({ file: "a.ts", rows, entities: ["early", "late", "gone"], spans: { early: { start: 1, end: 5 }, late: { start: 36, end: 40 } } });
  const parts = cutUnit(unit, { budget: Math.ceil(unit.tokens / 2) + 20 });
  assert.ok(parts.length >= 2);
  assert.deepEqual(parts[0].entities, ["early", "gone"]);
  assert.deepEqual(parts.at(-1)!.entities, ["late", "gone"]);
});

test("cutUnit: a unit with no rows over the budget is kept, not dropped", () => {
  const unit: Unit = { file: "empty.ts", rows: [], tokens: 40, entities: [] };
  assert.deepEqual(cutUnit(unit, { budget: 10 }), [unit]);
});

test("cutUnit: cost added on top of rows and heading carries to every part", () => {
  const rows = Array.from({ length: 40 }, (_, index) => ({ text: `line ${index + 1} with some words in it`, line: index + 1 }));
  const plain = unitOf({ file: "a.ts", rows, entities: ["a"] });
  const parts = cutUnit({ ...plain, tokens: plain.tokens + 50 }, { budget: Math.ceil(plain.tokens / 2) + 60 });
  assert.ok(parts.length >= 2);
  for (const part of parts) {
    assert.equal(part.tokens, unitOf(part).tokens + 50);
    assert.ok(part.tokens <= Math.ceil(plain.tokens / 2) + 60);
  }
});
