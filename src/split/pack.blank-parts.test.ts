// A part of blank lines only shows its reader nothing, so cutUnit leaves it out.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cutUnit, type Row, unitOf } from "./pack.ts";

interface PartsOptions {
  budget: number;
}

function rowsOf(texts: string[]): Row[] {
  return texts.map((text, index) => ({ text, line: index + 1 }));
}

/** The lines and the part label of each part `texts` is cut into. */
function partsOf(texts: string[], options: PartsOptions): { lines: string[]; part: { index: number; count: number } | undefined }[] {
  const unit = unitOf({ file: "a.ts", rows: rowsOf(texts), entities: [] });
  return cutUnit(unit, options).map((part) => ({ lines: part.rows.map((row) => row.text), part: part.part }));
}

/** Room for one of the long lines below and not for a second line. */
const LONG = "alpha beta gamma delta epsilon zeta eta theta iota kappa lambda omicron sigma upsilon omega";
const ONE_LINE = unitOf({ file: "a.ts", rows: rowsOf([LONG]), entities: [] }).tokens + 1;

test("cutUnit: a blank last line is no part of its own", () => {
  assert.deepEqual(partsOf([LONG, LONG, ""], { budget: ONE_LINE }), [
    { lines: [LONG], part: { index: 1, count: 2 } },
    { lines: [LONG], part: { index: 2, count: 2 } },
  ]);
});

test("cutUnit: a blank line between two parts is left out of the count", () => {
  assert.deepEqual(partsOf([LONG, " ", LONG], { budget: ONE_LINE }), [
    { lines: [LONG], part: { index: 1, count: 2 } },
    { lines: [LONG], part: { index: 2, count: 2 } },
  ]);
});

test("cutUnit: one line of text with blank lines around it is one unlabelled part within the budget", () => {
  assert.deepEqual(partsOf(["", LONG, ""], { budget: ONE_LINE }), [{ lines: ["", LONG], part: undefined }]);
});

test("cutUnit: a removed or added blank line of a diff is kept", () => {
  assert.deepEqual(partsOf([LONG, "+"], { budget: ONE_LINE }).map((part) => part.lines), [[LONG], ["+"]]);
});
