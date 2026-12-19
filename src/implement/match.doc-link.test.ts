// A `{@link name}` in a unit's own doc comment is a use of the import `name`, so the import is a context entry of that unit (issue #371).
import { test } from "node:test";
import assert from "node:assert/strict";
import { matchedUnits } from "./match.ts";

const STUB = '  throw new Error("skeleton-notimplemented");';
const MATCH = [/skeleton-notimplemented/];
const IMPORT_LINE = 'import { format } from "./fmt.ts";';

function text(...lines: string[]): string {
  return lines.join("\n") + "\n";
}

interface ImportEntryOptions {
  line: number;
  statement: string;
}

function importEntry(options: ImportEntryOptions) {
  return { name: `import:${options.line}`, rows: [{ text: options.statement, line: options.line }], import: true };
}

test("a {@link} in a unit's top-level doc comment is a use of the import, so the import is a context entry", async () => {
  const file = "src/a.ts";
  const source = text(
    IMPORT_LINE,
    "",
    "/**",
    " * Renders via {@link format}.",
    " */",
    "export function total(n: number): string {",
    STUB,
    "}",
  );
  const result = await matchedUnits(file, { text: source, match: MATCH });
  assert.equal(result.units.length, 1);
  assert.deepEqual(result.units[0]?.context, [importEntry({ line: 1, statement: IMPORT_LINE })]);
});

test("a {@link} on the second line of a multi-line top-level doc comment is a use of the import", async () => {
  const file = "src/a.ts";
  const source = text(
    IMPORT_LINE,
    "",
    "/**",
    " * Formats the total.",
    " * Renders via {@link format}.",
    " */",
    "export function total(n: number): string {",
    STUB,
    "}",
  );
  const result = await matchedUnits(file, { text: source, match: MATCH });
  assert.equal(result.units.length, 1);
  assert.deepEqual(result.units[0]?.context, [importEntry({ line: 1, statement: IMPORT_LINE })]);
});

test("control: a {@link} inside the function body is a use of the import and is a context entry", async () => {
  const file = "src/a.ts";
  const source = text(
    IMPORT_LINE,
    "",
    "export function total(n: number): string {",
    "  /**",
    "   * Renders via {@link format}.",
    "   */",
    STUB,
    "}",
  );
  const result = await matchedUnits(file, { text: source, match: MATCH });
  assert.equal(result.units.length, 1);
  assert.deepEqual(result.units[0]?.context, [importEntry({ line: 1, statement: IMPORT_LINE })]);
});

test("negative: an import named in no part of the unit, doc comment included, is not a context entry", async () => {
  const file = "src/a.ts";
  const source = text(
    IMPORT_LINE,
    "",
    "/**",
    " * Renders the total of the lines.",
    " */",
    "export function total(n: number): string {",
    STUB,
    "}",
  );
  const result = await matchedUnits(file, { text: source, match: MATCH });
  assert.equal(result.units.length, 1);
  assert.deepEqual((result.units[0]?.context ?? []).filter((entry) => entry.import), []);
});

test("a {@link} in a plain // comment is not a use of the import, so the import is not a context entry", async () => {
  const file = "src/a.ts";
  const source = text(
    IMPORT_LINE,
    "",
    "// see {@link format}",
    "export function total(n: number): string {",
    STUB,
    "}",
  );
  const result = await matchedUnits(file, { text: source, match: MATCH });
  assert.equal(result.units.length, 1);
  assert.deepEqual((result.units[0]?.context ?? []).filter((entry) => entry.import), []);
});

test("a {@link} in a plain /* */ comment is not a use of the import, so the import is not a context entry", async () => {
  const file = "src/a.ts";
  const source = text(
    IMPORT_LINE,
    "",
    "/* {@link format} */",
    "export function total(n: number): string {",
    STUB,
    "}",
  );
  const result = await matchedUnits(file, { text: source, match: MATCH });
  assert.equal(result.units.length, 1);
  assert.deepEqual((result.units[0]?.context ?? []).filter((entry) => entry.import), []);
});

test("a {@link} in a unit's top-level doc comment names a same-file declaration, which is a context entry", async () => {
  const file = "src/a.ts";
  const source = text(
    "interface Config {",
    "  a: number;",
    "}",
    "",
    "/**",
    " * Totals per {@link Config}.",
    " */",
    "export function total(n: number): string {",
    STUB,
    "}",
  );
  const result = await matchedUnits(file, { text: source, match: MATCH });
  assert.equal(result.units.length, 1);
  assert.deepEqual((result.units[0]?.context ?? []).map((entry) => entry.name), ["Config"]);
});
