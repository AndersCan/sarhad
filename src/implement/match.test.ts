import { test } from "node:test";
import assert from "node:assert/strict";
import { matchedUnits } from "./match.ts";
import { unitOf } from "../split/pack.ts";

const STUB = 'throw new Error("skeleton-notimplemented");';

function text(...lines: string[]): string {
  return lines.join("\n") + "\n";
}

test("only the entity a pattern matches is selected", async () => {
  const file = "src/pick.ts";
  const alpha = ["export function alphaFn(): number {", "  " + STUB, "}"];
  const beta = ["export function betaFn(): number {", "  " + STUB, "}"];
  const result = await matchedUnits(file, { text: text(...alpha, "", ...beta), match: [/betaFn/] });
  const expected = unitOf({
    file,
    rows: [
      { text: beta[0], line: 5 },
      { text: beta[1], line: 6 },
      { text: beta[2], line: 7 },
    ],
    entities: ["betaFn"],
    spans: { betaFn: { start: 5, end: 7 } },
  });
  assert.deepEqual(result, { units: [expected], warnings: [] });
});

test("no pattern matching gives no units and no warnings", async () => {
  const result = await matchedUnits("src/none.ts", {
    text: text("export function noneFn(): number {", "  " + STUB, "}"),
    match: [/missing/],
  });
  assert.deepEqual(result, { units: [], warnings: [] });
});

test("an empty match list selects nothing", async () => {
  const result = await matchedUnits("src/none.ts", {
    text: text("export function noneFn(): number {", "  " + STUB, "}"),
    match: [],
  });
  assert.deepEqual(result, { units: [], warnings: [] });
});

test("a missing final newline still gives every line once", async () => {
  const file = "src/bare.ts";
  const result = await matchedUnits(file, {
    text: "export function bareFn(): number {\n  " + STUB + "\n}",
    match: [/bareFn/],
  });
  const expected = unitOf({
    file,
    rows: [
      { text: "export function bareFn(): number {", line: 1 },
      { text: "  " + STUB, line: 2 },
      { text: "}", line: 3 },
    ],
    entities: ["bareFn"],
    spans: { bareFn: { start: 1, end: 3 } },
  });
  assert.deepEqual(result, { units: [expected], warnings: [] });
});

test("two selected entities separated by an unselected one are two units", async () => {
  const file = "src/apart.ts";
  const first = ["export function firstFn(): number {", "  " + STUB, "}"];
  const middle = ["export function middleFn(): number {", "  " + STUB, "}"];
  const last = ["export function lastFn(): number {", "  " + STUB, "}"];
  const result = await matchedUnits(file, {
    text: text(...first, "", ...middle, "", ...last),
    match: [/firstFn/, /lastFn/],
  });
  const expected = [
    unitOf({ file, rows: [{ text: first[0], line: 1 }, { text: first[1], line: 2 }, { text: first[2], line: 3 }], entities: ["firstFn"], spans: { firstFn: { start: 1, end: 3 } } }),
    unitOf({ file, rows: [{ text: last[0], line: 9 }, { text: last[1], line: 10 }, { text: last[2], line: 11 }], entities: ["lastFn"], spans: { lastFn: { start: 9, end: 11 } } }),
  ];
  assert.deepEqual(result, { units: expected, warnings: [] });
});

test("a unit's context names a declaration it uses from outside the unit", async () => {
  const file = "src/self.ts";
  const lines = [
    "export interface Shape {",
    "  sides: number;",
    "}",
    "",
    "export function countSides(shape: Shape): number {",
    "  " + STUB,
    "}",
  ];
  const result = await matchedUnits(file, { text: text(...lines), match: [/countSides/] });
  const expected = unitOf({
    file,
    rows: [
      { text: lines[4], line: 5 },
      { text: lines[5], line: 6 },
      { text: lines[6], line: 7 },
    ],
    entities: ["countSides"],
    spans: { countSides: { start: 5, end: 7 } },
    context: [
      {
        name: "Shape",
        rows: [
          { text: lines[0], line: 1 },
          { text: lines[1], line: 2 },
          { text: lines[2], line: 3 },
        ],
      },
    ],
  });
  assert.deepEqual(result, { units: [expected], warnings: [] });
});

test("a declaration named by two selected entities appears once in their context", async () => {
  const file = "src/shared.ts";
  const lines = [
    "export type Tone = string;",
    "",
    "export function warmFn(tone: Tone): string {",
    "  " + STUB,
    "}",
    "",
    "export function coolFn(tone: Tone): string {",
    "  " + STUB,
    "}",
  ];
  const result = await matchedUnits(file, { text: text(...lines), match: [/Fn\(/] });
  assert.equal(result.units.length, 2);
  assert.equal(result.units[0].context?.length, 1);
  assert.equal(result.units[1].context?.length, 1);
  assert.deepEqual(result.warnings, []);
});

test("the tokens of a unit do not change when its context is added", async () => {
  const file = "src/cost.ts";
  const lines = [
    "export type Tone = string;",
    "",
    "export function warmFn(tone: Tone): string {",
    "  " + STUB,
    "}",
  ];
  const result = await matchedUnits(file, { text: text(...lines), match: [/warmFn/] });
  const bare = unitOf({
    file,
    rows: [
      { text: lines[2], line: 3 },
      { text: lines[3], line: 4 },
      { text: lines[4], line: 5 },
    ],
    entities: ["warmFn"],
    spans: { warmFn: { start: 3, end: 5 } },
  });
  assert.equal(result.units[0].tokens, bare.tokens);
});
