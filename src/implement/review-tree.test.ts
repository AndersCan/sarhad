// Adversarial checks on which imports a unit shows, now that uses come from the syntax tree.
import { test } from "node:test";
import assert from "node:assert/strict";
import { matchedUnits } from "./match.ts";
import { contextText } from "./context.ts";

const MATCH = [/skeleton-notimplemented/];
const STUB = '  throw new Error("skeleton-notimplemented");';
const PY_STUB = "    raise NotImplementedError('skeleton-notimplemented')";

interface ShowsOptions {
  file: string;
  imports: string[];
  body: string[];
}

/** Whether the first import line of `options` appears in the context text of the unit its body yields. */
async function shows(options: ShowsOptions): Promise<boolean> {
  const source = [...options.imports, "", ...options.body].join("\n") + "\n";
  const result = await matchedUnits(options.file, { text: source, match: MATCH });
  assert.equal(result.units.length, 1, "expected exactly one unit");
  const [unit] = result.units;
  return contextText(unit, { shown: new Set() }).includes(options.imports[0]);
}

const FORMAT = 'import { format } from "./fmt.ts";';

test("JSX element `<Format />` in a .tsx unit shows the import", async () => {
  const body = ["export function run() {", "  return <Format />;", STUB, "}"];
  assert.equal(await shows({ file: "a.tsx", imports: ['import { Format } from "./fmt.tsx";'], body }), true);
});

test("JSX namespace element `<ns.Format />` shows the namespace import", async () => {
  const body = ["export function run() {", "  return <ns.Format />;", STUB, "}"];
  assert.equal(await shows({ file: "a.tsx", imports: ['import * as ns from "./fmt.tsx";'], body }), true);
});

test("decorator `@format` on a method shows the import", async () => {
  const body = ["export class K {", "  @format()", "  m(): void {", STUB, "  }", "}"];
  assert.equal(await shows({ file: "a.ts", imports: [FORMAT], body }), true);
});

test("`typeof format` in a unit shows the import", async () => {
  const body = ["export function run(): void {", "  const t: typeof format = format;", STUB, "}"];
  assert.equal(await shows({ file: "a.ts", imports: [FORMAT], body }), true);
});

test("`keyof Format` in a unit shows the import", async () => {
  const body = ["export function run(): void {", "  let k: keyof Format;", STUB, "}"];
  assert.equal(await shows({ file: "a.ts", imports: ['import { Format } from "./fmt.ts";'], body }), true);
});

test("generic argument `Array<Format>` shows the import", async () => {
  const body = ["export function run(): Array<Format> {", STUB, "}"];
  assert.equal(await shows({ file: "a.ts", imports: ['import { Format } from "./fmt.ts";'], body }), true);
});

test("`new Format()` shows the import", async () => {
  const body = ["export function run(): void {", "  new Format();", STUB, "}"];
  assert.equal(await shows({ file: "a.ts", imports: ['import { Format } from "./fmt.ts";'], body }), true);
});

test("a namespace import used as `ns.x()` shows the import", async () => {
  const body = ["export function run(): void {", "  ns.x();", STUB, "}"];
  assert.equal(await shows({ file: "a.ts", imports: ['import * as ns from "./fmt.ts";'], body }), true);
});

test("a default import used as `fmt()` shows the import", async () => {
  const body = ["export function run(): string {", "  return fmt();", STUB, "}"];
  assert.equal(await shows({ file: "a.ts", imports: ['import fmt from "./fmt.ts";'], body }), true);
});

test("an aliased import `import { format as f }` used as `f()` shows the import", async () => {
  const body = ["export function run(): string {", "  return f();", STUB, "}"];
  assert.equal(await shows({ file: "a.ts", imports: ['import { format as f } from "./fmt.ts";'], body }), true);
});

test("`import fmt = require()` used as `fmt.x()` shows the import", async () => {
  const body = ["export function run(): void {", "  fmt.x();", STUB, "}"];
  assert.equal(await shows({ file: "a.ts", imports: ['import fmt = require("./fmt");'], body }), true);
});

test("a use inside a template literal substitution shows the import", async () => {
  const body = ["export function run(): string {", "  return `${format}`;", STUB, "}"];
  assert.equal(await shows({ file: "a.ts", imports: [FORMAT], body }), true);
});

test("a shorthand property `{ format }` shows the import", async () => {
  const body = ["export function run(): object {", "  return { format };", STUB, "}"];
  assert.equal(await shows({ file: "a.ts", imports: [FORMAT], body }), true);
});

test("a JSX attribute value `x={format}` shows the import", async () => {
  const body = ["export function run(): JSX.Element {", "  return <div x={format} />;", STUB, "}"];
  assert.equal(await shows({ file: "a.tsx", imports: [FORMAT], body }), true);
});

test("a type-only use in a parameter shows the import", async () => {
  const body = ["export function run(f: Format): void {", STUB, "}"];
  assert.equal(await shows({ file: "a.ts", imports: ['import { Format } from "./fmt.ts";'], body }), true);
});

test("an enum member access `Color.Red` shows the import of `Color`", async () => {
  const body = ["export function run(): Color {", "  return Color.Red;", STUB, "}"];
  assert.equal(await shows({ file: "a.ts", imports: ['import { Color } from "./c.ts";'], body }), true);
});

test("a use in a shown declaration row shows the import", async () => {
  const body = ["export interface Line {", "  f: Format;", "}", "export function run(l: Line): void {", STUB, "}"];
  assert.equal(await shows({ file: "a.ts", imports: ['import { Format } from "./fmt.ts";'], body }), true);
});

test("a use in an overload signature shows the import", async () => {
  const body = ["export function run(a: string): Format;", "export function run(a: Format): Format {", STUB, "}"];
  assert.equal(await shows({ file: "a.ts", imports: ['import { Format } from "./fmt.ts";'], body }), true);
});

test("a Python `import os.path` used as `os.path.join` shows the import", async () => {
  const body = ["def run():", "    return os.path.join('a')", PY_STUB];
  assert.equal(await shows({ file: "a.py", imports: ["import os.path"], body }), true);
});

test("a Python `import os.path as p` used as `p.join` shows the import", async () => {
  const body = ["def run():", "    return p.join('a')", PY_STUB];
  assert.equal(await shows({ file: "a.py", imports: ["import os.path as p"], body }), true);
});

test("a Python `from a import b as c` used as `c` shows the import", async () => {
  const body = ["def run():", "    return c()", PY_STUB];
  assert.equal(await shows({ file: "a.py", imports: ["from a import b as c"], body }), true);
});

test("a Python relative `from . import mod` used as `mod.x()` shows the import", async () => {
  const body = ["def run():", "    return mod.x()", PY_STUB];
  assert.equal(await shows({ file: "a.py", imports: ["from . import mod"], body }), true);
});

test("a Python decorator `@format` shows the import", async () => {
  const body = ["class K:", "    @format", "    def run(self):", PY_STUB];
  assert.equal(await shows({ file: "a.py", imports: ["from fmt import format"], body }), true);
});

test("a Python wildcard import is shown even when unused", async () => {
  const body = ["def run():", PY_STUB];
  assert.equal(await shows({ file: "a.py", imports: ["from money import *"], body }), true);
});

test("a TypeScript decorator on the line above the class shows the import", async () => {
  const body = ["@format", "export class K {", "  m(): void {", STUB, "  }", "}"];
  assert.equal(await shows({ file: "a.ts", imports: [FORMAT], body }), true);
});

test("`o.format()` member access does not show the import", async () => {
  const body = ["export function run(o: O): void {", "  o.format();", STUB, "}"];
  assert.equal(await shows({ file: "a.ts", imports: [FORMAT], body }), false);
});

test("a method signature `{ format(): string }` does not show the import", async () => {
  const body = ["export function run(o: { format(): string }): void {", STUB, "}"];
  assert.equal(await shows({ file: "a.ts", imports: [FORMAT], body }), false);
});

test("the string 'format' does not show the import", async () => {
  const body = ["export function run(): string {", "  return 'format';", STUB, "}"];
  assert.equal(await shows({ file: "a.ts", imports: [FORMAT], body }), false);
});

test("a `// format` comment does not show the import", async () => {
  const body = ["export function run(): void {", "  // format", STUB, "}"];
  assert.equal(await shows({ file: "a.ts", imports: [FORMAT], body }), false);
});

test("a Python `# format` comment does not show the import", async () => {
  const body = ["def run():", "    # format", PY_STUB];
  assert.equal(await shows({ file: "a.py", imports: ["from fmt import format"], body }), false);
});

test("a Python keyword argument name `f(format=1)` does not show the import", async () => {
  const body = ["def run():", "    f(format=1)", PY_STUB];
  assert.equal(await shows({ file: "a.py", imports: ["from fmt import format"], body }), false);
});

test("a use only in a JSDoc `{@link format}` inside the unit shows the import", async () => {
  const body = ["export class K {", "  /** Uses {@link format}. */", "  m(): void {", STUB, "  }", "}"];
  assert.equal(await shows({ file: "a.ts", imports: [FORMAT], body }), true);
});

test("`ns.Format` in a type position does not show an unrelated `Format` import", async () => {
  const body = ["export function run(x: ns.Format): void {", STUB, "}"];
  assert.equal(await shows({ file: "a.ts", imports: ['import { Format } from "./fmt.ts";', 'import * as ns from "./o.ts";'], body }), false);
});
