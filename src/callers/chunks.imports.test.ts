import assert from "node:assert/strict";
import { fileCallerUnits } from "./units.ts";
import { packCallers } from "./chunks.ts";
import { test } from "node:test";
import type { Unit } from "../split/pack.ts";

interface SiteOptions {
  file: string;
}

function site(tokens: number, options: SiteOptions): Unit {
  return { file: options.file, rows: [{ text: "> run(applyDiscount);", line: 1 }], tokens, entities: ["site"] };
}

function filesPerChunk(units: Unit[]): string[][] {
  return packCallers(units, { budget: 100 }).map((chunk) => chunk.units.map((one) => one.file));
}

test("sarhad#160: a one-line export type re-export joins the call-site chunk", async function () {
  const units = [
    site(100, { file: "src/site.ts" }),
    ...(await fileCallerUnits("src/re.ts", { text: 'export type { applyDiscount } from "./cart.ts";\n', name: "applyDiscount", skip: [] })),
  ];
  assert.deepEqual(filesPerChunk(units), [["src/site.ts", "src/re.ts"]]);
});

test("sarhad#159: a default plus named import opening with a brace is import-only and joins the call-site chunk", async function () {
  const units = [
    site(100, { file: "src/site.ts" }),
    ...(await fileCallerUnits("src/re.ts", { text: 'import Pricing, {\n  applyDiscount,\n} from "./cart.ts";\n', name: "applyDiscount", skip: [] })),
  ];
  assert.deepEqual(filesPerChunk(units), [["src/site.ts", "src/re.ts"]]);
});

test("sarhad#159: a multi-row import type statement is import-only and joins the call-site chunk", async function () {
  const units = [
    site(100, { file: "src/site.ts" }),
    ...(await fileCallerUnits("src/re.ts", { text: 'import type {\n  applyDiscount,\n} from "./cart.ts";\n', name: "applyDiscount", skip: [] })),
  ];
  assert.deepEqual(filesPerChunk(units), [["src/site.ts", "src/re.ts"]]);
});

test("sarhad#159: a multi-row export type statement is import-only and joins the call-site chunk", async function () {
  const units = [
    site(100, { file: "src/site.ts" }),
    ...(await fileCallerUnits("src/re.ts", { text: 'export type {\n  applyDiscount,\n} from "./cart.ts";\n', name: "applyDiscount", skip: [] })),
  ];
  assert.deepEqual(filesPerChunk(units), [["src/site.ts", "src/re.ts"]]);
});
