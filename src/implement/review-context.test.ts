/**
 * Review of the #358 masker: each case is a real use of the import that the unit's context must show.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { matchedUnits } from "./match.ts";
import { contextText } from "./context.ts";

const MATCH = [/skeleton-notimplemented/];

interface ContextOfOptions {
  file: string;
  source: string;
}

async function contextOf(options: ContextOfOptions): Promise<string> {
  const result = await matchedUnits(options.file, { text: options.source, match: MATCH });
  assert.equal(result.units.length, 1);
  const [unit] = result.units;
  return contextText(unit, { shown: new Set() });
}

const TS_IMPORT = 'import { format } from "./fmt.ts";';

function tsSource(...body: string[]): string {
  return [TS_IMPORT, "", "export function total(n: number, s: string) {", ...body, '  throw new Error("skeleton-notimplemented");', "}", ""].join("\n");
}

function pySource(importLine: string, ...body: string[]): string {
  return [importLine, "", "def total(n, s):", ...body, '    raise RuntimeError("skeleton-notimplemented")', ""].join("\n");
}

interface AssertShownOptions {
  source: string;
  importLine: string;
}

async function assertShown(file: string, options: AssertShownOptions): Promise<void> {
  const block = await contextOf({ file, source: options.source });
  assert.ok(block.includes(options.importLine), `expected ${options.importLine} in context, got:\n${block}`);
}

// Actual: "" — the `'` in the regex opens a "string" to end of line, masking `format(n)`.
test("a regex literal holding a quote does not hide a later use on its line", async () => {
  await assertShown("src/r1.ts", { source: tsSource("  return s.replace(/'/g, format(n));"), importLine: TS_IMPORT });
});

// Actual: "" — the backtick in the regex opens a "template" that never closes, masking the rest of the unit.
test("a regex literal holding a backtick does not hide uses on later lines", async () => {
  await assertShown("src/r2.ts", { source: tsSource("  const tick = /`/;", "  return format(n);"), importLine: TS_IMPORT });
});

// Actual: "" — `\/\/` ends in `//`, read as a line comment.
test("a regex literal holding escaped slashes does not hide a later use on its line", async () => {
  await assertShown("src/r3.ts", { source: tsSource("  return s.split(/\\/\\//).map(format);"), importLine: TS_IMPORT });
});

// Actual: "" — the apostrophe in JSX text opens a "string" to end of line.
test("an apostrophe in JSX text does not hide a use in a JSX expression", async () => {
  const source = [TS_IMPORT, "", "export function Total(n: number) {", "  return <p>Don't miss {format(n)}</p>;", '  throw new Error("skeleton-notimplemented");', "}", ""].join("\n");
  await assertShown("src/r4.tsx", { source, importLine: TS_IMPORT });
});

// Actual: "" — every code unit after 8 astral characters is blanked 8 places too far right: `out` is code points, `index` UTF-16.
test("emoji in a string do not blank the code after it", async () => {
  await assertShown("src/r5.ts", { source: tsSource('  return "🎉🎉🎉🎉🎉🎉🎉🎉" + format(n);'), importLine: TS_IMPORT });
});

// Actual: "" — the f-string is masked as a plain string; Python f-string fields are code.
test("a use inside a Python f-string field is shown", async () => {
  await assertShown("src/r6.py", { source: pySource("from fmt import format", '    return f"{format(n)}"'), importLine: "from fmt import format" });
});

// Actual: "" — Python floor division `//` is read as a JS line comment.
test("Python floor division does not hide a later use on its line", async () => {
  await assertShown("src/r7.py", { source: pySource("from fmt import format", "    return n // 2 + format(n)"), importLine: "from fmt import format" });
});

// Actual: "" — `/*` in a Python comment opens a JS block comment that never closes.
test("a glob in a Python comment does not hide uses on later lines", async () => {
  await assertShown("src/r8.py", { source: pySource("from fmt import format", "    # reads src/*.py", "    return format(n)"), importLine: "from fmt import format" });
});

// Actual: "" — `{Decimal:` is taken for an object key; a Python dict key is an expression.
test("a Python dict key naming an import is a use", async () => {
  await assertShown("src/r9.py", { source: pySource("from decimal import Decimal", "    table = {Decimal: str}", "    return table"), importLine: "from decimal import Decimal" });
});

// Actual: "" — `'''` reads as `''` + an open `'`, masking the rest of the line.
test("a Python triple-quoted string does not hide a later use on its line", async () => {
  await assertShown("src/r10.py", { source: pySource("from fmt import format", "    return '''it's''' + format(n)"), importLine: "from fmt import format" });
});

// #358 gap (extra import, not a drop): a Python `#` comment is never masked, so a name only in it counts as a use.
test("a name only in a Python comment is not a use of the import", async () => {
  assert.equal(await contextOf({ file: "src/r11.py", source: pySource("from fmt import format", "    # format the total later", "    return n") }), "");
});

// Actual: "" — `, OFFSET:` in a multi-axis slice is taken for an object key.
test("a Python slice bound after a comma is a use", async () => {
  await assertShown("src/r12.py", { source: pySource("from shape import OFFSET", "    return s[0, OFFSET:]"), importLine: "from shape import OFFSET" });
});
