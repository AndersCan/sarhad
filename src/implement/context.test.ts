import { test } from "node:test";
import assert from "node:assert/strict";
import { type Entity, extract } from "../entities.ts";
import { contextOf, contextText, declarationRows, type FileOptions } from "./context.ts";
import type { Unit } from "../split/pack.ts";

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

test("declarationRows: a one-line class shows its line once, though its header and member header share it", async () => {
  const text = "export class Box { size(): number { return 1; } }\n";
  const options = await fileOf(text);
  const rows = declarationRows(topLevel(options.entities, { path: "Box" }), options);
  assert.deepEqual(rows, [{ text: "export class Box { size(): number { return 1; } }", line: 1 }]);
});

test("declarationRows: a variable whose own first line holds => shows only that line", async () => {
  const text = "export const double = (n: number) => n * 2;\n";
  const options = await fileOf(text);
  const rows = declarationRows(topLevel(options.entities, { path: "double" }), options);
  assert.deepEqual(rows, [{ text: "export const double = (n: number) => n * 2;", line: 1 }]);
});

test("contextOf: returns [] when the selected text names no other top-level declaration", async () => {
  const text = ["export interface Money {", "  amount: number;", "}", "export function zero(): number {", "  return 0;", "}", ""].join("\n");
  const options = await fileOf(text);
  assert.deepEqual(contextOf(topLevel(options.entities, { path: "zero" }), options), []);
});

test("contextOf: a name reached through a dot is named, since a dot is not an identifier character", async () => {
  const text = [
    "export interface Money {",
    "  amount: number;",
    "}",
    "export function read(order: { Money: number }): number {",
    "  return order.Money;",
    "}",
    "",
  ].join("\n");
  const options = await fileOf(text);
  const result = contextOf(topLevel(options.entities, { path: "read" }), options);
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

test("contextText: returns an empty string when the unit's context is an empty list", () => {
  const unit: Unit = { file: "cart.ts", rows: [], tokens: 0, entities: ["total"], context: [] };
  assert.equal(contextText(unit, { shown: new Set() }), "");
});

test("contextText: a single kept entry gives its heading and its rows with no blank line between entries", () => {
  const unit: Unit = {
    file: "cart.ts",
    rows: [],
    tokens: 0,
    entities: ["total"],
    context: [{ name: "Item", rows: [{ text: "export interface Item {" }, { text: "}" }] }],
  };
  const body = "export interface Item {\n}";
  const fence = "```";
  const expected = ["## Context in cart.ts: Item", "", fence, body, fence].join("\n");
  assert.equal(contextText(unit, { shown: new Set() }), expected);
});

interface LinkedTotalOptions {
  comment: string[];
}

/** The names `total` gets as context when `options.comment` sits directly above it and only a comment can name `Tax`. */
async function namesFor(options: LinkedTotalOptions): Promise<string[]> {
  const text = ["export interface Tax {", "  rate: number;", "}", "", ...options.comment, "export function total(): number {", "  return 0;", "}", ""];
  const file = await fileOf(text.join("\n"));
  return contextOf(topLevel(file.entities, { path: "total" }), file).map((entry) => entry.name);
}

test("contextOf: a {@link} in a doc comment below a line comment names its declaration (#470)", async () => {
  assert.deepEqual(await namesFor({ comment: ["// keep in sync with the server", "/** Totals; see {@link Tax}. */"] }), ["Tax"]);
  assert.deepEqual(await namesFor({ comment: ["// keep in sync", "/**", " * Totals.", " * See {@link Tax}.", " */"] }), ["Tax"]);
});

test("contextOf: a {@link} in a line comment names nothing, with or without a doc comment below it", async () => {
  assert.deepEqual(await namesFor({ comment: ["// see {@link Tax}"] }), []);
  assert.deepEqual(await namesFor({ comment: ["// see {@link Tax}", "/** Totals the cart. */"] }), []);
});

test("contextOf: a {@link} in a line comment or a plain block names nothing beside a doc comment that has none", async () => {
  assert.deepEqual(await namesFor({ comment: ["/** Totals the cart. */", "// see {@link Tax}"] }), []);
  assert.deepEqual(await namesFor({ comment: ["/** One. */", "// see {@link Tax}", "/** Two. */"] }), []);
  assert.deepEqual(await namesFor({ comment: ["/** Totals the cart. */", "/* see {@link Tax} */"] }), []);
  assert.deepEqual(await namesFor({ comment: ["/**/", "// see {@link Tax}"] }), []);
});

test("contextOf: a {@link} in a doc comment above a line comment names its declaration", async () => {
  assert.deepEqual(await namesFor({ comment: ["/** Totals; see {@link Tax}. */", "// keep in sync"] }), ["Tax"]);
});
