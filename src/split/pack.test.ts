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

test("cutUnit: one row over the budget is kept as the whole unit, with no part field", () => {
  const unit: Unit = { file: "long.ts", rows: [{ text: "+".repeat(400), line: 1 }], tokens: 200, entities: ["f"] };
  const [only] = cutUnit(unit, { budget: 20 });
  assert.deepEqual(only, unit);
  assert.equal("part" in only, false);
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

test("cutUnit: a part costs only the entities it names, so a hunk naming many is not cut row by row", () => {
  const lines = Array.from({ length: 400 }, (_, index) => index + 1);
  const rows = lines.map((line) => ({ text: `+  method${line}(): number { return ${line}; }`, line }));
  const entities = lines.map((line) => `Klass::method${line}`);
  const spans = Object.fromEntries(entities.map((name, index) => [name, { start: index + 1, end: index + 1 }]));
  const parts = cutUnit(unitOf({ file: "klass.ts", rows, entities, spans }), { budget: 800 });
  assert.ok(parts.length < 40, `${parts.length} parts`);
  for (const part of parts) assert.ok(part.tokens <= 800, `${part.tokens} tokens`);
  assert.deepEqual(parts.flatMap((part) => part.entities), entities);
});

test("cutUnit: a hunk header is never a part on its own", () => {
  const long = "a".repeat(4000);
  const rows: Row[] = [{ text: "@@ -1 +1 @@" }, { text: `-var m=${long}` }, { text: `+var n=${long}`, line: 1 }];
  const parts = cutUnit(unitOf({ file: "min.js", rows, entities: [] }), { budget: 200 });
  assert.deepEqual(parts.map((part) => part.rows.map((row) => row.text.slice(0, 6))), [["@@ -1 ", "-var m"], ["+var n"]]);
});

test("cutUnit: a removed line is named by the entity its replacement sits in", () => {
  const ones = "1 + ".repeat(20);
  const twos = "2 + ".repeat(20);
  const rows: Row[] = [
    { text: "@@ -1,4 +1,4 @@" },
    ...["a", "b", "c", "d"].map((name) => ({ text: `-function ${name}() { return ${ones}1; }` })),
    ...["a", "b", "c", "d"].map((name, index) => ({ text: `+function ${name}() { return ${twos}2; }`, line: index + 1 })),
  ];
  const spans = { a: { start: 1, end: 1 }, b: { start: 2, end: 2 }, c: { start: 3, end: 3 }, d: { start: 4, end: 4 } };
  const unit = unitOf({ file: "a.ts", rows, entities: ["a", "b", "c", "d"], spans });
  const parts = cutUnit(unit, { budget: Math.ceil(unit.tokens / 2) });
  assert.ok(parts.length >= 2);
  assert.deepEqual(parts[0].entities, ["a", "b", "c", "d"].filter((name) => parts[0].rows.some((row) => row.text.startsWith(`-function ${name}`) || row.text.startsWith(`+function ${name}`))));
  for (const part of parts) assert.equal(part.whole, unit);
});

test("cutUnit: removed lines with no added line after them are named by the line the run sits at", () => {
  const rows: Row[] = [{ text: "+x = 1;", line: 1 }, { text: "-a = 2;" }, { text: "-b = 3;" }, { text: " ctx", line: 2 }];
  const spans = { f: { start: 1, end: 1 }, g: { start: 2, end: 2 } };
  const unit = unitOf({ file: "p.ts", rows, entities: ["f", "g"], spans });
  const parts = cutUnit(unit, { budget: 1 });
  assert.deepEqual(parts.map((part) => part.entities), [["f"], ["g"], ["g"], ["g"]]);
});

test("cutUnit: a part that exactly fills the budget is not cut", () => {
  const rows: Row[] = Array.from({ length: 6 }, (_, index) => ({ text: "x = 1;", line: index + 1 }));
  const unit = unitOf({ file: "e.ts", rows, entities: [] });
  // Two rows cost exactly 36 tokens with this file's frame, so a 36-token budget holds two rows per part.
  assert.deepEqual(cutUnit(unit, { budget: 36 }).map((part) => part.rows.length), [2, 2, 2]);
});

test("pack: a file's later run never goes to a chunk before its earlier one", () => {
  const units: Unit[] = [["a.ts", 250], ["z.ts", 165], ["z.ts", 165], ["z.ts", 165]].map(([file, tokens]) => ({ file: String(file), rows: [], tokens: Number(tokens), entities: [] }));
  const chunks = pack(units, { budget: 437 });
  const holders = units.slice(1).map((unit) => chunks.find((chunk) => chunk.units.includes(unit))?.id ?? 0);
  assert.deepEqual(holders, [...holders].sort((left, right) => left - right));
});

test("pack: a tier's note narrows only its own chunks", () => {
  const units = ["h1", "h2", "m1", "m2"].map((file) => makeUnit(`${file}.ts`, 4, { tier: file.startsWith("h") ? "high" : "mid" }));
  const budget = units[0].tokens * 2;
  const chunks = pack(units, { budget, notes: { high: 10 } });
  assert.deepEqual(chunks.map((chunk) => [chunk.tier, chunk.units.length]), [["high", 1], ["high", 1], ["mid", 2]]);
});

test("cutUnit: a run of rows with no line at the unit's end is cut without reading past it", () => {
  const rows: Row[] = [{ text: "+a", line: 1 }, { text: "-b" }, { text: "-c" }];
  const unit = unitOf({ file: "end.ts", rows, entities: ["f"], spans: { f: { start: 1, end: 1 } } });
  assert.doesNotThrow(() => cutUnit(unit, { budget: 1 }));
});

test("cutUnit: with no row that has a line, every part names every entity, spanned or not", () => {
  const rows: Row[] = Array.from({ length: 30 }, (_, index) => ({ text: `-old line ${index} with words in it` }));
  const parts = cutUnit(unitOf({ file: "gone.ts", rows, entities: ["a", "b"], spans: { a: { start: 1, end: 1 }, b: { start: 2, end: 2 } } }), { budget: 80 });
  assert.ok(parts.length >= 2);
  for (const part of parts) assert.deepEqual(part.entities, ["a", "b"]);
});

test("cutUnit: every part's tokens, counting each entity it names, are within the budget", () => {
  const lines = Array.from({ length: 40 }, (_, index) => index + 1);
  const rows = lines.map((line) => ({ text: `+  method${line}(): number { return ${line}; }`, line }));
  const entities = lines.map((line) => `K::method${line}`);
  const spans = Object.fromEntries(entities.map((name, index) => [name, { start: index + 1, end: index + 1 }]));
  const unit = unitOf({ file: "k.ts", rows, entities, spans });
  for (let budget = 60; budget <= 300; budget += 7) {
    for (const part of cutUnit(unit, { budget })) assert.ok(part.tokens <= budget, `${part.tokens} tokens at budget ${budget}`);
  }
});
interface TokenUnit {
  file: string;
  tokens: number;
}

function tokenUnit(options: TokenUnit): Unit {
  return { file: options.file, rows: [], tokens: options.tokens, entities: [options.file] };
}

test("pack: a file's later run goes to the chunk its earlier run went to when that chunk has room", () => {
  const units = [
    { file: "c.ts", tokens: 32 }, { file: "f.ts", tokens: 38 }, { file: "d.ts", tokens: 21 }, { file: "f.ts", tokens: 23 },
    { file: "f.ts", tokens: 40 }, { file: "d.ts", tokens: 27 }, { file: "d.ts", tokens: 39 }, { file: "f.ts", tokens: 46 },
  ].map(tokenUnit);
  const chunks = pack(units, { budget: 82 });
  assert.deepEqual(chunks.map((chunk) => chunk.units.map((unit) => `${unit.file}:${unit.tokens}`)), [
    ["c.ts:32", "d.ts:21", "d.ts:27"],
    ["f.ts:38", "f.ts:23"],
    ["f.ts:40", "d.ts:39"],
    ["f.ts:46"],
  ]);
});
