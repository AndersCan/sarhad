// Imports a unit uses are shown beside it as context entries named `import:<line>`, one per group of statements sharing a line, with the rows of the group.
import { test } from "node:test";
import assert from "node:assert/strict";
import { matchedUnits } from "./match.ts";
import { contextText } from "./context.ts";
import { renderChunk, type SplitResult } from "../split/render.ts";
import { unitOf } from "../split/pack.ts";
import type { Context } from "../split/pack.ts";

const STUB = '  throw new Error("skeleton-notimplemented");';
const MATCH = [/skeleton-notimplemented/];

function text(...lines: string[]): string {
  return lines.join("\n") + "\n";
}

const LINE_DECLARATION = [
  { text: "export interface Line {", line: 4 },
  { text: "  price: Money;", line: 5 },
  { text: "  qty: number;", line: 6 },
  { text: "}", line: 7 },
];

test("an import naming a type a shown declaration uses is a context entry, an unused import is not", async () => {
  const file = "src/cart.ts";
  const source = text(
    'import { add, type Money } from "./money.ts";',
    'import { format } from "./fmt.ts";',
    "",
    "export interface Line {",
    "  price: Money;",
    "  qty: number;",
    "}",
    "",
    "export function total(lines: Line[]): Money {",
    STUB,
    "}",
  );
  const result = await matchedUnits(file, { text: source, match: MATCH });
  const importEntry = { name: "import:1", rows: [{ text: 'import { add, type Money } from "./money.ts";', line: 1 }], import: true };
  const lineEntry = { name: "Line", rows: LINE_DECLARATION };
  const context: Context[] = [importEntry, lineEntry];
  const expected = unitOf({
    file,
    rows: [
      { text: "export function total(lines: Line[]): Money {", line: 9 },
      { text: STUB, line: 10 },
      { text: "}", line: 11 },
    ],
    entities: ["total"],
    spans: { total: { start: 9, end: 11 } },
    context,
  });
  assert.deepEqual(result, { units: [expected], warnings: [] });
});

test("an import used only by a shown declaration, not by the unit's own text, is a context entry", async () => {
  const file = "src/cart.ts";
  const source = text(
    'import { add, type Money } from "./money.ts";',
    'import { format } from "./fmt.ts";',
    "",
    "export interface Line {",
    "  price: Money;",
    "  qty: number;",
    "}",
    "",
    "export function count(lines: Line[]): number {",
    STUB,
    "}",
  );
  const result = await matchedUnits(file, { text: source, match: MATCH });
  assert.deepEqual(result.units[0]?.context, [
    { name: "import:1", rows: [{ text: 'import { add, type Money } from "./money.ts";', line: 1 }], import: true },
    { name: "Line", rows: LINE_DECLARATION },
  ]);
});

test("a multi-line import is one context entry with every row of the statement, named by its first line", async () => {
  const file = "src/cart.ts";
  const source = text(
    "import {",
    "  add,",
    "  type Money,",
    '} from "./money.ts";',
    "",
    "export function total(): Money {",
    STUB,
    "}",
  );
  const result = await matchedUnits(file, { text: source, match: MATCH });
  assert.deepEqual(result.units[0]?.context, [
    {
      name: "import:1",
      rows: [
        { text: "import {", line: 1 },
        { text: "  add,", line: 2 },
        { text: "  type Money,", line: 3 },
        { text: '} from "./money.ts";', line: 4 },
      ],
      import: true,
    },
  ]);
});

test("a re-export and a side-effect import are never context entries, even when the re-exported name is used", async () => {
  const file = "src/cart.ts";
  const source = text(
    'export { x } from "./x.ts";',
    'import "./polyfill.ts";',
    "",
    "export function total(): number {",
    "  x();",
    STUB,
    "}",
  );
  const result = await matchedUnits(file, { text: source, match: MATCH });
  const expected = unitOf({
    file,
    rows: [
      { text: "export function total(): number {", line: 4 },
      { text: "  x();", line: 5 },
      { text: STUB, line: 6 },
      { text: "}", line: 7 },
    ],
    entities: ["total"],
    spans: { total: { start: 4, end: 7 } },
  });
  assert.deepEqual(result, { units: [expected], warnings: [] });
});

test("a namespace import used as a member access is a context entry, an unused default import is not", async () => {
  const file = "src/cart.ts";
  const source = text(
    'import * as path from "node:path";',
    'import fs from "node:fs";',
    "",
    "export function build(): string {",
    '  const p = path.join("a", "b");',
    STUB,
    "}",
  );
  const result = await matchedUnits(file, { text: source, match: MATCH });
  assert.deepEqual(result.units[0]?.context, [
    { name: "import:1", rows: [{ text: 'import * as path from "node:path";', line: 1 }], import: true },
  ]);
});

test("a Python from-import used by the unit is a context entry", async () => {
  const file = "src/a.py";
  const source = text(
    "from typing import List",
    "",
    "def f(xs: List[int]) -> int:",
    '    raise NotImplementedError("skeleton-notimplemented")',
  );
  const result = await matchedUnits(file, { text: source, match: MATCH });
  assert.deepEqual(result.units[0]?.context, [
    { name: "import:1", rows: [{ text: "from typing import List", line: 1 }], import: true },
  ]);
});

test("contextText heads a single used import with its file and the word imports, and shows its statement", async () => {
  const file = "src/cart.ts";
  const source = text(
    'import { add, type Money } from "./money.ts";',
    'import { format } from "./fmt.ts";',
    "",
    "export interface Line {",
    "  price: Money;",
    "  qty: number;",
    "}",
    "",
    "export function total(lines: Line[]): Money {",
    STUB,
    "}",
  );
  const result = await matchedUnits(file, { text: source, match: MATCH });
  assert.equal(result.units.length, 1);
  const text0 = contextText(result.units[0], { shown: new Set() });
  assert.equal(
    text0,
    [
      "## Context in src/cart.ts: imports, Line",
      "",
      "```",
      'import { add, type Money } from "./money.ts";',
      "",
      "export interface Line {",
      "  price: Money;",
      "  qty: number;",
      "}",
      "```",
    ].join("\n"),
  );
});

test("contextText puts two used import statements on consecutive lines, with no blank line between them", async () => {
  const file = "src/cart.ts";
  const source = text(
    'import { add } from "./add.ts";',
    'import { type Money } from "./money.ts";',
    "",
    "export interface Line {",
    "  price: Money;",
    "}",
    "",
    "export function total(lines: Line[]): number {",
    "  add(1, 2);",
    STUB,
    "}",
  );
  const result = await matchedUnits(file, { text: source, match: MATCH });
  assert.equal(result.units.length, 1);
  const text0 = contextText(result.units[0], { shown: new Set() });
  assert.equal(
    text0,
    [
      "## Context in src/cart.ts: imports, Line",
      "",
      "```",
      'import { add } from "./add.ts";',
      'import { type Money } from "./money.ts";',
      "",
      "export interface Line {",
      "  price: Money;",
      "}",
      "```",
    ].join("\n"),
  );
});

test("two import statements on one line are one context entry, shown as one line, not twice", async () => {
  const file = "src/a.py";
  const source = text("import os; import sys", "", "def f() -> int:", "    return os.sep + sys.sep", '    raise NotImplementedError("skeleton-notimplemented")');
  const result = await matchedUnits(file, { text: source, match: [/skeleton-notimplemented/] });
  assert.equal(result.units.length, 1);
  const names = (result.units[0]?.context ?? []).map((entry) => entry.name);
  assert.deepEqual(names, ["import:1"]);
  const shown = contextText(result.units[0], { shown: new Set() });
  assert.equal(shown.split("import os; import sys").length - 1, 1, shown);
});

test("contextText with only import entries heads them as imports alone", async () => {
  const file = "src/cart.ts";
  const source = text(
    'import { add } from "./add.ts";',
    "",
    "export function total(): number {",
    "  add(1, 2);",
    STUB,
    "}",
  );
  const result = await matchedUnits(file, { text: source, match: MATCH });
  assert.equal(result.units.length, 1);
  const text0 = contextText(result.units[0], { shown: new Set() });
  assert.equal(text0, ["## Context in src/cart.ts: imports", "", "```", 'import { add } from "./add.ts";', "```"].join("\n"));
});

/**
 * Import entries are keyed by start line, and a chunk shows each key once. Two statements on one line, the
 * second spanning more lines: useA's entry holds line 1 only, useB's lines 1-3 under the same key, so the chunk drops
 * useB's entry and never shows the `b` it imports.
 */
test("a chunk shows every line of each import its units use", async () => {
  const source = [
    'import { a } from "./a.ts"; import {',
    "  b,",
    '} from "./b.ts";',
    "",
    "export function useA(): number {",
    '  throw new Error("skeleton-notimplemented");',
    "  return a;",
    "}",
    "",
    "export const gap = 1;",
    "",
    "export function useB(): number {",
    '  throw new Error("skeleton-notimplemented");',
    "  return b;",
    "}",
    "",
  ].join("\n");
  const { units } = await matchedUnits("src/m.ts", { text: source, match: [/skeleton-notimplemented/] });
  assert.equal(units.length, 2);
  const chunk = { id: 1, tokens: 0, units };
  const result: SplitResult = { mode: "implement", maxTokens: 4000, notes: {}, chunks: [chunk], warnings: [], match: true };
  const markdown = renderChunk(chunk, { result });
  assert.match(markdown, /^ {2}b,$/m, markdown);
});
