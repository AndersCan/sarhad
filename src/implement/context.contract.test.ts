import { test } from "node:test";
import assert from "node:assert/strict";
import { type Entity, extract } from "../entities.ts";
import { contextOf, contextText, declarationRows, type FileOptions } from "./context.ts";
import { fenceFor, type Row, type Unit } from "../split/pack.ts";

async function fileOf(text: string): Promise<FileOptions> {
  const lines = text.split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  const entities = await extract("cart.ts", text);
  if (!entities) throw new Error("extract returned no entities");
  return { entities, lines };
}

interface TopLevelOptions {
  path: string;
}

function topLevel(entities: Entity[], options: TopLevelOptions): Entity {
  const found = entities.find((entity) => entity.path === options.path && entity.parent === null);
  if (!found) throw new Error(`no top-level entity ${options.path}`);
  return found;
}

test("declarationRows: comment block takes lines from its first comment line to startLine - 1, including a */ line back to its /* line", async () => {
  const text = [
    'import { Money } from "./money.ts";',
    "/**",
    " * Adds two amounts.",
    " */",
    "export function add(a: Money, b: Money): Money {",
    "  return a;",
    "}",
    "",
  ].join("\n");
  const options = await fileOf(text);
  const rows: Row[] = declarationRows(topLevel(options.entities, { path: "add" }), options);
  assert.deepEqual(rows, [
    { text: "/**", line: 2 },
    { text: " * Adds two amounts.", line: 3 },
    { text: " */", line: 4 },
    { text: "export function add(a: Money, b: Money): Money {", line: 5 },
  ]);
});

test("declarationRows: comment block stops at a blank line, so a comment above the blank line is not taken", async () => {
  const text = [
    "// Unrelated note.",
    "",
    "// Adds one.",
    "export function one(): number {",
    "  return 1;",
    "}",
    "",
  ].join("\n");
  const options = await fileOf(text);
  const rows = declarationRows(topLevel(options.entities, { path: "one" }), options);
  assert.deepEqual(rows, [
    { text: "// Adds one.", line: 3 },
    { text: "export function one(): number {", line: 4 },
  ]);
});

test("declarationRows: comment block stops at a code line, so a comment below a preceding declaration's end is taken but nothing above it", async () => {
  const text = [
    "export const LIMIT = 3;",
    "// Adds one.",
    "export function one(): number {",
    "  return LIMIT;",
    "}",
    "",
  ].join("\n");
  const options = await fileOf(text);
  const rows = declarationRows(topLevel(options.entities, { path: "one" }), options);
  assert.deepEqual(rows, [
    { text: "// Adds one.", line: 2 },
    { text: "export function one(): number {", line: 3 },
  ]);
});

test("declarationRows: kind interface takes every line from startLine to endLine, with its comment block above", async () => {
  const text = [
    "/** A sum of money. */",
    "export interface Money {",
    "  amount: number;",
    "  currency: string;",
    "}",
    "",
  ].join("\n");
  const options = await fileOf(text);
  const rows = declarationRows(topLevel(options.entities, { path: "Money" }), options);
  assert.deepEqual(rows, [
    { text: "/** A sum of money. */", line: 1 },
    { text: "export interface Money {", line: 2 },
    { text: "  amount: number;", line: 3 },
    { text: "  currency: string;", line: 4 },
    { text: "}", line: 5 },
  ]);
});

test("declarationRows: kind type takes every line from startLine to endLine", async () => {
  const text = ["export type Currency =", '  | "EUR"', '  | "USD";', ""].join("\n");
  const options = await fileOf(text);
  const rows = declarationRows(topLevel(options.entities, { path: "Currency" }), options);
  assert.deepEqual(rows, [
    { text: "export type Currency =", line: 1 },
    { text: '  | "EUR"', line: 2 },
    { text: '  | "USD";', line: 3 },
  ]);
});

test("declarationRows: kind enum takes every line from startLine to endLine", async () => {
  const text = ["export enum Side {", "  Buy,", "  Sell,", "}", ""].join("\n");
  const options = await fileOf(text);
  const rows = declarationRows(topLevel(options.entities, { path: "Side" }), options);
  assert.deepEqual(rows, [
    { text: "export enum Side {", line: 1 },
    { text: "  Buy,", line: 2 },
    { text: "  Sell,", line: 3 },
    { text: "}", line: 4 },
  ]);
});

test("declarationRows: kind class takes its header, each member's header lines, and an endLine that is only } and ;, not the member bodies or member comments", async () => {
  const text = [
    "export class Cart {",
    "  /** Adds an item. */",
    "  add(item: Item): void {",
    "    this.items.push(item);",
    "  }",
    "  total(): number {",
    "    return 0;",
    "  }",
    "}",
    "",
  ].join("\n");
  const options = await fileOf(text);
  const rows = declarationRows(topLevel(options.entities, { path: "Cart" }), options);
  assert.deepEqual(rows, [
    { text: "export class Cart {", line: 1 },
    { text: "  add(item: Item): void {", line: 3 },
    { text: "  total(): number {", line: 6 },
    { text: "}", line: 9 },
  ]);
});

test("declarationRows: kind class leaves out endLine when that line holds more than } and ;", async () => {
  const text = [
    "export class Cart {",
    "  size(): number {",
    "    return 0;",
    "  }",
    "} // end of Cart",
    "",
  ].join("\n");
  const options = await fileOf(text);
  const rows = declarationRows(topLevel(options.entities, { path: "Cart" }), options);
  assert.deepEqual(rows, [
    { text: "export class Cart {", line: 1 },
    { text: "  size(): number {", line: 2 },
  ]);
});

test("declarationRows: kind variable ends at the first line containing =>, even inside a multi-line span", async () => {
  const text = [
    "export const apply = (",
    "  f: (n: number) => number,",
    "  n: number,",
    ") => f(n);",
    "",
  ].join("\n");
  const options = await fileOf(text);
  const rows = declarationRows(topLevel(options.entities, { path: "apply" }), options);
  assert.deepEqual(rows, [
    { text: "export const apply = (", line: 1 },
    { text: "  f: (n: number) => number,", line: 2 },
  ]);
});

test("declarationRows: kind variable ends at the first line that, trimmed, ends with {", async () => {
  const text = ["export const config = {", "  retries: 3,", "};", ""].join("\n");
  const options = await fileOf(text);
  const rows = declarationRows(topLevel(options.entities, { path: "config" }), options);
  assert.deepEqual(rows, [{ text: "export const config = {", line: 1 }]);
});

test("declarationRows: kind variable ends at the first line that, trimmed, ends with [", async () => {
  const text = ["export const sizes = [", "  1,", "  2,", "];", ""].join("\n");
  const options = await fileOf(text);
  const rows = declarationRows(topLevel(options.entities, { path: "sizes" }), options);
  assert.deepEqual(rows, [{ text: "export const sizes = [", line: 1 }]);
});

test("declarationRows: kind variable with no line containing =>, ending with { or [ shows only startLine", async () => {
  const text = ["export const total = first +", "  second;", ""].join("\n");
  const options = await fileOf(text);
  const rows = declarationRows(topLevel(options.entities, { path: "total" }), options);
  assert.deepEqual(rows, [{ text: "export const total = first +", line: 1 }]);
});

test("declarationRows: any other kind takes the lines of its header, through the signature and not the body", async () => {
  const text = [
    "export function place(",
    "  order: Order,",
    "  at: Date,",
    "): Receipt {",
    "  return receipt;",
    "}",
    "",
  ].join("\n");
  const options = await fileOf(text);
  const rows = declarationRows(topLevel(options.entities, { path: "place" }), options);
  assert.deepEqual(rows, [
    { text: "export function place(", line: 1 },
    { text: "  order: Order,", line: 2 },
    { text: "  at: Date,", line: 3 },
    { text: "): Receipt {", line: 4 },
  ]);
});

test("contextOf: a candidate is named when its name occurs as a bare reference", async () => {
  const text = [
    "export interface Money {",
    "  amount: number;",
    "}",
    "export function total(items: Money[]): number {",
    "  return items.length;",
    "}",
    "",
  ].join("\n");
  const options = await fileOf(text);
  const result = contextOf(topLevel(options.entities, { path: "total" }), options);
  assert.deepEqual(result, [
    {
      name: "Money",
      rows: [
        { text: "export interface Money {", line: 1 },
        { text: "  amount: number;", line: 2 },
        { text: "}", line: 3 },
      ],
    },
  ]);
});

test("contextOf: a name occurring only in a comment or a string of the selected text is named", async () => {
  const text = [
    "export interface Money {",
    "  amount: number;",
    "}",
    "export function label(): string {",
    "  // Money is shown first",
    '  return "Money";',
    "}",
    "",
  ].join("\n");
  const options = await fileOf(text);
  const result = contextOf(topLevel(options.entities, { path: "label" }), options);
  assert.deepEqual(result, [
    {
      name: "Money",
      rows: [
        { text: "export interface Money {", line: 1 },
        { text: "  amount: number;", line: 2 },
        { text: "}", line: 3 },
      ],
    },
  ]);
});

test("contextOf: a name with an identifier character right before it, ASCII, $, _ or non-ASCII letter, is not named", async () => {
  const text = [
    "export interface Money {",
    "  amount: number;",
    "}",
    "export function label(): number {",
    "  const XMoney = 1;",
    "  const $Money = 2;",
    "  const _Money = 3;",
    "  const éMoney = 4;",
    "  return XMoney + $Money + _Money + éMoney;",
    "}",
    "",
  ].join("\n");
  const options = await fileOf(text);
  const result = contextOf(topLevel(options.entities, { path: "label" }), options);
  assert.deepEqual(result, []);
});

test("contextOf: a name with an identifier character right after it, letter, digit, $ or _, is not named", async () => {
  const text = [
    "export interface Money {",
    "  amount: number;",
    "}",
    "export function label(): number {",
    "  const MoneyX = 1;",
    "  const Money2 = 2;",
    "  const Money$ = 3;",
    "  const Money_ = 4;",
    "  return MoneyX + Money2 + Money$ + Money_;",
    "}",
    "",
  ].join("\n");
  const options = await fileOf(text);
  const result = contextOf(topLevel(options.entities, { path: "label" }), options);
  assert.deepEqual(result, []);
});

test("contextOf: a name at the end of the selected text counts as having no identifier character after it, so it is named", async () => {
  const text = [
    "export interface Money {",
    "  amount: number;",
    "}",
    "export type Price = Money",
    "",
  ].join("\n");
  const options = await fileOf(text);
  const result = contextOf(topLevel(options.entities, { path: "Price" }), options);
  assert.deepEqual(result, [
    {
      name: "Money",
      rows: [
        { text: "export interface Money {", line: 1 },
        { text: "  amount: number;", line: 2 },
        { text: "}", line: 3 },
      ],
    },
  ]);
});

test("contextOf: the name match is case-sensitive, so money does not name Money", async () => {
  const text = [
    "export interface Money {",
    "  amount: number;",
    "}",
    "export function total(): number {",
    "  const money = 1;",
    "  return money;",
    "}",
    "",
  ].join("\n");
  const options = await fileOf(text);
  const result = contextOf(topLevel(options.entities, { path: "total" }), options);
  assert.deepEqual(result, []);
});

test("contextOf: the selected entity is never a candidate for itself", async () => {
  const text = [
    "export function Money(): number {",
    "  return Money.length;",
    "}",
    "",
  ].join("\n");
  const options = await fileOf(text);
  const result = contextOf(topLevel(options.entities, { path: "Money" }), options);
  assert.deepEqual(result, []);
});

test("contextOf: a class member is never a candidate, even when its name occurs in the selected text", async () => {
  const text = [
    "export class Cart {",
    "  total(): number {",
    "    return 0;",
    "  }",
    "}",
    "export function report(): number {",
    "  return total();",
    "}",
    "",
  ].join("\n");
  const options = await fileOf(text);
  const result = contextOf(topLevel(options.entities, { path: "report" }), options);
  assert.deepEqual(result, []);
});

test("contextOf: one entry per named candidate, ordered by startLine, with each candidate's comment block in its rows", async () => {
  const text = [
    "/** An item. */",
    "export interface Item {",
    "  sku: string;",
    "}",
    "export interface Money {",
    "  amount: number;",
    "}",
    "export function total(money: Money, item: Item): number {",
    "  return 0;",
    "}",
    "",
  ].join("\n");
  const options = await fileOf(text);
  const result = contextOf(topLevel(options.entities, { path: "total" }), options);
  assert.deepEqual(result, [
    {
      name: "Item",
      rows: [
        { text: "/** An item. */", line: 1 },
        { text: "export interface Item {", line: 2 },
        { text: "  sku: string;", line: 3 },
        { text: "}", line: 4 },
      ],
    },
    {
      name: "Money",
      rows: [
        { text: "export interface Money {", line: 5 },
        { text: "  amount: number;", line: 6 },
        { text: "}", line: 7 },
      ],
    },
  ]);
});

const moneyRows = [
  { text: "export interface Money {" },
  { text: "  amount: number;" },
  { text: "}" },
];
const itemRows = [{ text: "export interface Item {" }, { text: "}" }];
const moneyBody = "export interface Money {\n  amount: number;\n}";
const itemBody = "export interface Item {\n}";

function unitWithContext(): Unit {
  return {
    file: "cart.ts",
    rows: [],
    tokens: 0,
    entities: ["total"],
    context: [
      { name: "Money", rows: moneyRows },
      { name: "Item", rows: itemRows },
    ],
  };
}

test("contextText: shows the kept entries' names in order in the heading, then their rows joined by newline, entries by a blank line, in a fence from fenceFor", () => {
  const body = `${moneyBody}\n\n${itemBody}`;
  const fence = fenceFor(body);
  const expected = ["## Context in cart.ts: Money, Item", "", fence, body, fence].join("\n");
  assert.deepEqual(contextText(unitWithContext(), { shown: new Set() }), expected);
});

test("contextText: an entry whose cart.ts key is in shown is dropped, and shown is left as it was", () => {
  const shown = new Set(["cart.ts\0Money"]);
  const body = itemBody;
  const fence = fenceFor(body);
  const expected = ["## Context in cart.ts: Item", "", fence, body, fence].join("\n");
  assert.deepEqual(contextText(unitWithContext(), { shown }), expected);
  assert.deepEqual([...shown], ["cart.ts\0Money"]);
});

test("contextText: an entry is kept when its name is shown only for another file", () => {
  const shown = new Set(["other.ts\0Money"]);
  const body = `${moneyBody}\n\n${itemBody}`;
  const fence = fenceFor(body);
  const expected = ["## Context in cart.ts: Money, Item", "", fence, body, fence].join("\n");
  assert.deepEqual(contextText(unitWithContext(), { shown }), expected);
});

test("contextText: returns an empty string when every entry is already shown", () => {
  const shown = new Set(["cart.ts\0Money", "cart.ts\0Item"]);
  assert.deepEqual(contextText(unitWithContext(), { shown }), "");
});

test("contextText: returns an empty string when the unit has no context property", () => {
  const unit: Unit = { file: "cart.ts", rows: [], tokens: 0, entities: ["total"] };
  assert.deepEqual(contextText(unit, { shown: new Set() }), "");
});

test("contextText: the fence is one backtick longer than the longest backtick run in the body", () => {
  const unit: Unit = {
    file: "cart.ts",
    rows: [],
    tokens: 0,
    entities: ["total"],
    context: [{ name: "Money", rows: [{ text: 'const example = "```";' }] }],
  };
  const body = 'const example = "```";';
  const fence = fenceFor(body);
  assert.equal(fence, "````");
  const expected = ["## Context in cart.ts: Money", "", fence, body, fence].join("\n");
  assert.deepEqual(contextText(unit, { shown: new Set() }), expected);
});
