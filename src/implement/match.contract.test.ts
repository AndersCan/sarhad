import { test } from "node:test";
import assert from "node:assert/strict";
import { matchedUnits } from "./match.ts";
import { unitOf } from "../split/pack.ts";

const STUB = 'throw new Error("skeleton-notimplemented");';

function text(...lines: string[]): string {
  return lines.join("\n") + "\n";
}

interface RowsOptions {
  start: number;
  lines: string[];
}

function rowsFrom(options: RowsOptions) {
  return options.lines.map((line, index) => ({ text: line, line: options.start + index }));
}

interface StrayOptions {
  file: string;
  line: number;
}

function stray(options: StrayOptions): string {
  return `${options.file}:${options.line}: --match matches code outside any top-level entity (an anonymous default export or a top-level statement); it is not split`;
}

test("empty text gives no units and no warnings", async () => {
  const result = await matchedUnits("src/empty.ts", { text: "", match: [/anything/] });
  assert.deepEqual(result, { units: [], warnings: [] });
});

test("a file that extract does not parse gives no units and no warnings", async () => {
  const result = await matchedUnits("notes.md", {
    text: text("# Notes", "", "alphaFn is described here."),
    match: [/alphaFn/],
  });
  assert.deepEqual(result, { units: [], warnings: [] });
});

test("text is split on newlines and each line keeps its carriage return", async () => {
  const file = "src/crlf.ts";
  const result = await matchedUnits(file, {
    text: "export function crlfFn(): number {\r\n  " + STUB + "\r\n}\r\n",
    match: [/crlfFn/],
  });
  const expected = unitOf({
    file,
    rows: [
      { text: "export function crlfFn(): number {\r", line: 1 },
      { text: "  " + STUB + "\r", line: 2 },
      { text: "}\r", line: 3 },
    ],
    entities: ["crlfFn"],
    spans: { crlfFn: { start: 1, end: 3 } },
  });
  assert.deepEqual(result, { units: [expected], warnings: [] });
});

test("a class selected by a pattern on its method is one unit that lists only the class", async () => {
  const file = "src/store.ts";
  const lines = ["export class Store {", "  load(key: string): string {", "    " + STUB, "  }", "}"];
  const result = await matchedUnits(file, { text: text(...lines), match: [/load\(/] });
  const expected = unitOf({
    file,
    rows: rowsFrom({ start: 1, lines }),
    entities: ["Store"],
    spans: { Store: { start: 1, end: 5 } },
  });
  assert.deepEqual(result, { units: [expected], warnings: [] });
});

test("a top-level statement is never selected and a match on it warns at its line", async () => {
  const file = "src/side.ts";
  const result = await matchedUnits(file, {
    text: text(
      'import { helper } from "./helper.ts";',
      "console.log(helper());",
      "export function sideFn(): number {",
      "  " + STUB,
      "}",
    ),
    match: [/console/],
  });
  assert.deepEqual(result, { units: [], warnings: [stray({ file, line: 2 })] });
});

test("an entity is selected when any one of the patterns matches its text", async () => {
  const file = "src/picks.ts";
  const beta = ["export function betaFn(): number {", "  " + STUB, "}"];
  const gamma = ["export function gammaFn(): number {", "  " + STUB, "}"];
  const result = await matchedUnits(file, {
    text: text("export function alphaFn(): number {", "  " + STUB, "}", "", ...beta, "", ...gamma),
    match: [/nothingHere/, /betaFn/, /gammaFn/],
  });
  const expected = [
    unitOf({ file, rows: rowsFrom({ start: 5, lines: beta }), entities: ["betaFn"], spans: { betaFn: { start: 5, end: 7 } } }),
    unitOf({ file, rows: rowsFrom({ start: 9, lines: gamma }), entities: ["gammaFn"], spans: { gammaFn: { start: 9, end: 11 } } }),
  ];
  assert.deepEqual(result, { units: expected, warnings: [] });
});

test("a unit with no named declaration has no context key", async () => {
  const file = "src/lone.ts";
  const lines = ["export function loneFn(): number {", "  " + STUB, "}"];
  const result = await matchedUnits(file, { text: text(...lines), match: [/loneFn/] });
  const expected = unitOf({
    file,
    rows: rowsFrom({ start: 1, lines }),
    entities: ["loneFn"],
    spans: { loneFn: { start: 1, end: 3 } },
  });
  assert.deepEqual(result, { units: [expected], warnings: [] });
});

test("a g regex has lastIndex reset before each entity it tests", async () => {
  const file = "src/twins.ts";
  const one = ["export function alphaOne(): number {", "  " + STUB, "}"];
  const two = ["export function alphaTwo(): number {", "  " + STUB, "}"];
  const result = await matchedUnits(file, { text: text(...one, "", ...two), match: [/alpha/g] });
  const expected = [
    unitOf({ file, rows: rowsFrom({ start: 1, lines: one }), entities: ["alphaOne"], spans: { alphaOne: { start: 1, end: 3 } } }),
    unitOf({ file, rows: rowsFrom({ start: 5, lines: two }), entities: ["alphaTwo"], spans: { alphaTwo: { start: 5, end: 7 } } }),
  ];
  assert.deepEqual(result, { units: expected, warnings: [] });
});

test("a g regex has lastIndex reset before each stray-match line it tests", async () => {
  const file = "src/loud.ts";
  const result = await matchedUnits(file, {
    text: text('console.log("one");', 'console.log("two");'),
    match: [/console/g],
  });
  assert.deepEqual(result, { units: [], warnings: [stray({ file, line: 1 }), stray({ file, line: 2 })] });
});

test("an anonymous default export that a pattern matches warns at its line", async () => {
  const file = "src/fallback.ts";
  const result = await matchedUnits(file, {
    text: text('import { seed } from "./seed.ts";', "", "export default function () { " + STUB + " }"),
    match: [/export default function/],
  });
  assert.deepEqual(result, { units: [], warnings: [stray({ file, line: 3 })] });
});

test("a stray line matched by several patterns gives one warning for that line", async () => {
  const file = "src/twice.ts";
  const result = await matchedUnits(file, {
    text: text('console.log("once");'),
    match: [/console/, /once/],
  });
  assert.deepEqual(result, { units: [], warnings: [stray({ file, line: 1 })] });
});

test("overload signatures are pulled into the implementation's unit", async () => {
  const file = "src/over.ts";
  const lines = [
    "export function f(x: string): string;",
    "export function f(x: number): number;",
    "export function f(x: string | number): string | number {",
    "  " + STUB,
    "}",
  ];
  const result = await matchedUnits(file, { text: text(...lines), match: [/string \| number/] });
  const expected = unitOf({
    file,
    rows: rowsFrom({ start: 1, lines }),
    entities: ["f#3"],
    spans: { "f#3": { start: 3, end: 5 } },
  });
  assert.deepEqual(result, { units: [expected], warnings: [] });
});

test("a selected entity whose lines start on or before the unit before it joins that unit", async () => {
  const file = "src/join.ts";
  const lines = [
    "export function f(x: string): string;",
    "export function f(x: number): number;",
    "export function f(x: string | number): string | number {",
    "  " + STUB,
    "}",
  ];
  const result = await matchedUnits(file, {
    text: text(...lines),
    match: [/x: string\): string;/, /string \| number/],
  });
  const expected = unitOf({
    file,
    rows: rowsFrom({ start: 1, lines }),
    entities: ["f", "f#3"],
    spans: { f: { start: 1, end: 1 }, "f#3": { start: 3, end: 5 } },
  });
  assert.deepEqual(result, { units: [expected], warnings: [] });
});

test("the comment block above an entity is part of its unit", async () => {
  const file = "src/add.ts";
  const lines = [
    "/**",
    " * Adds two numbers.",
    " */",
    "export function add(a: number, b: number): number {",
    "  " + STUB,
    "}",
  ];
  const result = await matchedUnits(file, { text: text(...lines), match: [/function add/] });
  const expected = unitOf({
    file,
    rows: rowsFrom({ start: 1, lines }),
    entities: ["add"],
    spans: { add: { start: 4, end: 6 } },
  });
  assert.deepEqual(result, { units: [expected], warnings: [] });
});

test("a blank line stops the comment block above an entity", async () => {
  const file = "src/add.ts";
  const lines = [
    "/**",
    " * Adds two numbers.",
    " */",
    "export function add(a: number, b: number): number {",
    "  " + STUB,
    "}",
  ];
  const result = await matchedUnits(file, {
    text: text("// Historical note, not docs.", "", ...lines),
    match: [/function add/],
  });
  const expected = unitOf({
    file,
    rows: rowsFrom({ start: 3, lines }),
    entities: ["add"],
    spans: { add: { start: 6, end: 8 } },
  });
  assert.deepEqual(result, { units: [expected], warnings: [] });
});

test("a unit's context holds its named interface, type and function declarations in line order", async () => {
  const file = "src/summary.ts";
  const body = [
    "/** Builds the summary line. */",
    "export function summarize(options: RunOptions, tone: Tone): string {",
    "  " + STUB,
    "}",
  ];
  const result = await matchedUnits(file, {
    text: text(
      "/** Tone of a summary line. */",
      'export type Tone = "dry" | "warm";',
      "",
      "/** Options for one run. */",
      "export interface RunOptions {",
      "  strict: boolean;",
      "}",
      "",
      ...body,
    ),
    match: [/function summarize/],
  });
  const expected = unitOf({
    file,
    rows: rowsFrom({ start: 9, lines: body }),
    entities: ["summarize"],
    spans: { summarize: { start: 10, end: 12 } },
    context: [
      {
        name: "Tone",
        rows: rowsFrom({ start: 1, lines: ["/** Tone of a summary line. */", 'export type Tone = "dry" | "warm";'] }),
      },
      {
        name: "RunOptions",
        rows: rowsFrom({
          start: 4,
          lines: ["/** Options for one run. */", "export interface RunOptions {", "  strict: boolean;", "}"],
        }),
      },
    ],
  });
  assert.deepEqual(result, { units: [expected], warnings: [] });
});

test("a unit's context entries are not counted in its tokens", async () => {
  const file = "src/summary.ts";
  const body = [
    "/** Builds the summary line. */",
    "export function summarize(options: RunOptions, tone: Tone): string {",
    "  " + STUB,
    "}",
  ];
  const result = await matchedUnits(file, {
    text: text(
      "/** Tone of a summary line. */",
      'export type Tone = "dry" | "warm";',
      "",
      "/** Options for one run. */",
      "export interface RunOptions {",
      "  strict: boolean;",
      "}",
      "",
      ...body,
    ),
    match: [/function summarize/],
  });
  const base = unitOf({
    file,
    rows: rowsFrom({ start: 9, lines: body }),
    entities: ["summarize"],
    spans: { summarize: { start: 10, end: 12 } },
  });
  const context = [
    {
      name: "Tone",
      rows: rowsFrom({ start: 1, lines: ["/** Tone of a summary line. */", 'export type Tone = "dry" | "warm";'] }),
    },
    {
      name: "RunOptions",
      rows: rowsFrom({
        start: 4,
        lines: ["/** Options for one run. */", "export interface RunOptions {", "  strict: boolean;", "}"],
      }),
    },
  ];
  assert.deepEqual(result, { units: [{ ...base, context }], warnings: [] });
});
