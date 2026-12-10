import { callerScope, packCallers } from "./chunks.ts";
import type { Chunk, Unit } from "../split/pack.ts";
import assert from "node:assert/strict";
import { fileCallerUnits } from "./units.ts";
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

test("callerScope lists a name once per file, even across units", function () {
  const chunk = chunkOf([
    unit("src/s.ts", { tokens: 10, entities: ["Options::a", "load"] }),
    unit("src/s.ts", { tokens: 10, entities: ["Options::b"] }),
    unit("src/s.ts", { tokens: 10, entities: ["load"] }),
  ]);
  assert.deepEqual(callerScope(chunk), { "src/s.ts": { edit: ["Options", "load"] } });
});

test("callerScope leaves <top-level> out, and gives a file with only it an empty list", function () {
  const chunk = chunkOf([
    unit("src/main.ts", { tokens: 10, entities: ["<top-level>", "run"] }),
    unit("src/index.ts", { tokens: 10, entities: ["<top-level>"] }),
  ]);
  assert.deepEqual(callerScope(chunk), {
    "src/main.ts": { edit: ["run"] },
    "src/index.ts": { edit: [] },
  });
});

test("callerScope of a chunk with no units is empty", function () {
  assert.deepEqual(callerScope(chunkOf([])), {});
});

test("callerScope writes only edit, for every file", function () {
  const chunk = chunkOf([unit("src/a.ts", { tokens: 10, entities: ["run"] }), unit("src/b.ts", { tokens: 10, entities: ["<top-level>"] })]);
  assert.deepEqual(callerScope(chunk), {
    "src/a.ts": { edit: ["run"] },
    "src/b.ts": { edit: [] },
  });
});

interface ImportUnitOptions {
  tokens: number;
}

function importUnit(file: string, options: ImportUnitOptions): Unit {
  return {
    file,
    rows: [{ text: '> import { applyDiscount } from "./cart.ts";', line: 1 }],
    tokens: options.tokens,
    entities: ["<top-level>"],
  };
}

test("packCallers puts import-only units into the chunk that holds the call sites", function () {
  const site = unit("src/site.ts", { tokens: 60, entities: ["checkout"] });
  const imports = [1, 2, 3, 4].map((n) => importUnit(`src/imp${n}.ts`, { tokens: 72 }));
  const chunks = packCallers([site, ...imports], { budget: 153 });
  assert.deepEqual(chunks, [{ id: 1, tokens: 60 + 4 * 72, units: [site, ...imports] }]);
});

test("packCallers does not make a chunk of import-only units when the budget is tight", function () {
  const site = unit("src/site.ts", { tokens: 100, entities: ["checkout"] });
  const imports = [1, 2, 3, 4].map((n) => importUnit(`src/imp${n}.ts`, { tokens: 72 }));
  const chunks = packCallers([site, ...imports], { budget: 153 });
  assert.equal(chunks.length, 1);
  assert.deepEqual(chunks[0].units, [site, ...imports]);
});

test("packCallers packs only import-only units as before when there are no call sites", function () {
  const a = importUnit("src/a.ts", { tokens: 60 });
  const b = importUnit("src/b.ts", { tokens: 40 });
  const c = importUnit("src/c.ts", { tokens: 41 });
  assert.deepEqual(packCallers([a, b, c], { budget: 100 }), [
    { id: 1, tokens: 100, units: [a, b] },
    { id: 2, tokens: 41, units: [c] },
  ]);
});

interface SiteUnitOptions {
  tokens: number;
  text: string;
}

function siteUnit(file: string, options: SiteUnitOptions): Unit {
  return { file, rows: [{ text: options.text, line: 1 }], tokens: options.tokens, entities: ["checkout"] };
}

test("packCallers treats an export-from unit as import-only, so it joins the call-site chunk", function () {
  const site = unit("src/site.ts", { tokens: 100, entities: ["checkout"] });
  const reexport = siteUnit("src/re.ts", { tokens: 72, text: '> export { applyDiscount } from "./cart.ts";' });
  const chunks = packCallers([site, reexport], { budget: 153 });
  assert.deepEqual(chunks, [{ id: 1, tokens: 172, units: [site, reexport] }]);
});

test("packCallers treats an export-star-from unit as import-only, so it joins the call-site chunk", function () {
  const site = unit("src/site.ts", { tokens: 100, entities: ["checkout"] });
  const star = siteUnit("src/star.ts", { tokens: 72, text: '> export * from "./cart.ts";' });
  assert.deepEqual(packCallers([site, star], { budget: 153 }), [{ id: 1, tokens: 172, units: [site, star] }]);
});

test("packCallers keeps an export without a from clause, or a from in other code, as a call site", function () {
  const site = unit("src/site.ts", { tokens: 100, entities: ["checkout"] });
  const texts = ["> export { applyDiscount };", "> export const total = applyDiscount(1);", "> export const from = 1;", '> run(" from ");'];
  for (const text of texts) {
    const other = siteUnit("src/other.ts", { tokens: 72, text });
    assert.deepEqual(packCallers([site, other], { budget: 153 }), [
      { id: 1, tokens: 100, units: [site] },
      { id: 2, tokens: 72, units: [other] },
    ], text);
  }
});

test("packCallers keeps a marked call line as a call site, not an import", function () {
  const imp = importUnit("src/c.ts", { tokens: 50 });
  const x = siteUnit("src/x.ts", { tokens: 60, text: "> run();" });
  const y = siteUnit("src/y.ts", { tokens: 60, text: "> run();" });
  const chunks = packCallers([imp, x, y], { budget: 100 });
  assert.deepEqual(chunks, [
    { id: 1, tokens: 110, units: [imp, x] },
    { id: 2, tokens: 60, units: [y] },
  ]);
});

test("packCallers places an import in the chunk of its own file, not another file's chunk", function () {
  const a = unit("src/a.ts", { tokens: 60, entities: ["a"] });
  const b = unit("src/b.ts", { tokens: 60, entities: ["b"] });
  const imp = importUnit("src/b.ts", { tokens: 10 });
  const chunks = packCallers([a, b, imp], { budget: 100 });
  assert.deepEqual(chunks, [
    { id: 1, tokens: 60, units: [a] },
    { id: 2, tokens: 70, units: [b, imp] },
  ]);
});

test("packCallers places an import in the first chunk it fits in, when it fits exactly", function () {
  const a = unit("src/a.ts", { tokens: 70, entities: ["a"] });
  const b = unit("src/b.ts", { tokens: 60, entities: ["b"] });
  const imp = importUnit("src/c.ts", { tokens: 30 });
  const chunks = packCallers([a, b, imp], { budget: 100 });
  assert.deepEqual(chunks, [
    { id: 1, tokens: 100, units: [a, imp] },
    { id: 2, tokens: 60, units: [b] },
  ]);
});

test("packCallers places an import in the lightest chunk when none holds its file or fits it", function () {
  const a = unit("src/a.ts", { tokens: 70, entities: ["a"] });
  const b = unit("src/b.ts", { tokens: 60, entities: ["b"] });
  const imp = importUnit("src/c.ts", { tokens: 50 });
  const chunks = packCallers([a, b, imp], { budget: 100 });
  assert.deepEqual(chunks, [
    { id: 1, tokens: 70, units: [a] },
    { id: 2, tokens: 110, units: [b, imp] },
  ]);
});

test("packCallers places an import in the earlier chunk when two lightest chunks tie", function () {
  const a = unit("src/a.ts", { tokens: 60, entities: ["a"] });
  const b = unit("src/b.ts", { tokens: 60, entities: ["b"] });
  const imp = importUnit("src/c.ts", { tokens: 50 });
  const chunks = packCallers([a, b, imp], { budget: 100 });
  assert.deepEqual(chunks, [
    { id: 1, tokens: 110, units: [a, imp] },
    { id: 2, tokens: 60, units: [b] },
  ]);
});

test("a multi-line import is not left alone in a chunk of its own", async () => {
  const a = 'import {\n  applyDiscount,\n} from "./defs.ts";\n';
  const b = "export function g() { return applyDiscount(1); }\n";
  const [multiLineImport] = await fileCallerUnits("src/a.ts", { text: a, name: "applyDiscount", skip: [] });
  const [multiLineSite] = await fileCallerUnits("src/b.ts", { text: b, name: "applyDiscount", skip: [] });
  const chunks = packCallers([multiLineImport, multiLineSite], { budget: multiLineSite.tokens + 1 });
  assert.ok(chunks.every((chunk) => chunk.units.some((one) => one.file !== "src/a.ts")));
});

test("packCallers keeps a call after an unclosed brace that is not an import as a call site", function () {
  const site = unit("src/site.ts", { tokens: 100, entities: ["checkout"] });
  const rows = [{ text: "const totals = {", line: 1 }, { text: "> applyDiscount();", line: 2 }];
  const other: Unit = { file: "src/other.ts", rows, tokens: 72, entities: ["checkout"] };
  assert.deepEqual(packCallers([site, other], { budget: 153 }), [
    { id: 1, tokens: 100, units: [site] },
    { id: 2, tokens: 72, units: [other] },
  ]);
});
