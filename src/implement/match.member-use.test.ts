/**
 * A name counts as a use of an import only where it refers to the import: member accesses, property signatures and string
 * contents do not (issue #358).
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

/** The context text of the single unit `options.source` yields for `options.file` under the match pattern. */
async function contextOf(options: ContextOfOptions): Promise<string> {
  const result = await matchedUnits(options.file, { text: options.source, match: MATCH });
  assert.equal(result.units.length, 1);
  const [unit] = result.units;
  return contextText(unit, { shown: new Set() });
}

test("a member access of the same name is not a use of the import", async () => {
  const source = [
    'import { format } from "./fmt.ts";',
    "",
    "export function total(o: { format(): string }) {",
    "  return o.format();",
    '  throw new Error("skeleton-notimplemented");',
    "}",
    "",
  ].join("\n");
  assert.equal(await contextOf({ file: "src/a.ts", source }), "");
});

test("a name only inside a string is not a use of the import", async () => {
  const source = [
    'import { format } from "./fmt.ts";',
    "",
    "export function total(n: number) {",
    '  const key = "format";',
    '  throw new Error("skeleton-notimplemented");',
    "}",
    "",
  ].join("\n");
  assert.equal(await contextOf({ file: "src/c.ts", source }), "");
});

test("a plain call of the imported name is shown as context", async () => {
  const source = [
    'import { format } from "./fmt.ts";',
    "",
    "export function total(n: number): string {",
    "  return format(n);",
    '  throw new Error("skeleton-notimplemented");',
    "}",
    "",
  ].join("\n");
  const block = await contextOf({ file: "src/b1.ts", source });
  assert.ok(block.includes('import { format } from "./fmt.ts";'), `expected the import in context, got:\n${block}`);
});

test("a shorthand property of the imported name is shown as context", async () => {
  const source = [
    'import { format } from "./fmt.ts";',
    "",
    "export function total(n: number) {",
    "  return { format };",
    '  throw new Error("skeleton-notimplemented");',
    "}",
    "",
  ].join("\n");
  const block = await contextOf({ file: "src/b2.ts", source });
  assert.ok(block.includes('import { format } from "./fmt.ts";'), `expected the import in context, got:\n${block}`);
});

test("a type use of an imported type is shown as context", async () => {
  const source = [
    'import type { Format } from "./fmt.ts";',
    "",
    "export function total(n: number) {",
    "  let f: Format;",
    '  throw new Error("skeleton-notimplemented");',
    "}",
    "",
  ].join("\n");
  const block = await contextOf({ file: "src/b3.ts", source });
  assert.ok(block.includes('import type { Format } from "./fmt.ts";'), `expected the import in context, got:\n${block}`);
});

test("a Python from-import used as a call is shown as context", async () => {
  const source = [
    "from fmt import format",
    "",
    "def total(n):",
    "    return format(n)",
    '    raise RuntimeError("skeleton-notimplemented")',
    "",
  ].join("\n");
  const block = await contextOf({ file: "src/b4.py", source });
  assert.ok(block.includes("from fmt import format"), `expected the import in context, got:\n${block}`);
});

test("a use inside a template literal interpolation is shown as context", async () => {
  const source = [
    'import { format } from "./fmt.ts";',
    "",
    "export function total(n: number): string {",
    "  return `${format(n)}`;",
    '  throw new Error("skeleton-notimplemented");',
    "}",
    "",
  ].join("\n");
  const block = await contextOf({ file: "src/b5.ts", source });
  assert.ok(block.includes('import { format } from "./fmt.ts";'), `expected the import in context, got:\n${block}`);
});
