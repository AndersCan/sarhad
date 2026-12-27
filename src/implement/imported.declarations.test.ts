import { test } from "node:test";
import assert from "node:assert/strict";
import { type ImportBinding, importedDeclarations, type RepoSource } from "./imported.ts";

function sourceOf(files: Record<string, string>): RepoSource {
  return { files: new Set(Object.keys(files)), read: (file) => files[file] };
}

interface BindingOfOptions {
  imported: string;
  specifier: string;
}

function bindingOf(local: string, options: BindingOfOptions): ImportBinding {
  return { local, imported: options.imported, specifier: options.specifier };
}

test("an interface is shown whole", async () => {
  const source = sourceOf({ "lib.ts": "export interface Opts {\n  strict: boolean;\n  level: number;\n}\n" });
  const found = await importedDeclarations(new Set(["Opts"]), {
    file: "main.ts",
    bindings: [bindingOf("Opts", { imported: "Opts", specifier: "./lib.ts" })],
    source,
  });
  assert.deepEqual(found, [
    {
      name: "Opts",
      from: "lib.ts",
      rows: [
        { text: "export interface Opts {", line: 1 },
        { text: "  strict: boolean;", line: 2 },
        { text: "  level: number;", line: 3 },
        { text: "}", line: 4 },
      ],
    },
  ]);
});

test("a type alias is shown whole", async () => {
  const source = sourceOf({ "lib.ts": "export type Mode = \"a\" | \"b\";\n" });
  const found = await importedDeclarations(new Set(["Mode"]), {
    file: "main.ts",
    bindings: [bindingOf("Mode", { imported: "Mode", specifier: "./lib.ts" })],
    source,
  });
  assert.deepEqual(found, [{ name: "Mode", from: "lib.ts", rows: [{ text: "export type Mode = \"a\" | \"b\";", line: 1 }] }]);
});

test("an enum is shown whole", async () => {
  const source = sourceOf({ "lib.ts": "export enum Color {\n  Red,\n  Blue,\n}\n" });
  const found = await importedDeclarations(new Set(["Color"]), {
    file: "main.ts",
    bindings: [bindingOf("Color", { imported: "Color", specifier: "./lib.ts" })],
    source,
  });
  assert.deepEqual(found, [
    {
      name: "Color",
      from: "lib.ts",
      rows: [
        { text: "export enum Color {", line: 1 },
        { text: "  Red,", line: 2 },
        { text: "  Blue,", line: 3 },
        { text: "}", line: 4 },
      ],
    },
  ]);
});

test("a function is shown by its signature only", async () => {
  const source = sourceOf({ "lib.ts": "export function run(input: string): number {\n  return input.length;\n}\n" });
  const found = await importedDeclarations(new Set(["run"]), {
    file: "main.ts",
    bindings: [bindingOf("run", { imported: "run", specifier: "./lib.ts" })],
    source,
  });
  assert.deepEqual(found, [{ name: "run", from: "lib.ts", rows: [{ text: "export function run(input: string): number {", line: 1 }] }]);
});

test("every overload of a function is shown", async () => {
  const source = sourceOf({
    "lib.ts": "export function pick(a: string): string;\nexport function pick(a: number): number;\nexport function pick(a: any): any {\n  return a;\n}\n",
  });
  const found = await importedDeclarations(new Set(["pick"]), {
    file: "main.ts",
    bindings: [bindingOf("pick", { imported: "pick", specifier: "./lib.ts" })],
    source,
  });
  assert.deepEqual(found, [
    { name: "pick", from: "lib.ts", rows: [{ text: "export function pick(a: string): string;", line: 1 }] },
    { name: "pick#2", from: "lib.ts", rows: [{ text: "export function pick(a: number): number;", line: 2 }] },
    { name: "pick#3", from: "lib.ts", rows: [{ text: "export function pick(a: any): any {", line: 3 }] },
  ]);
});

test("a renamed import is found by its local name and shown by its imported name", async () => {
  const source = sourceOf({ "lib.ts": "export interface Opts {\n  strict: boolean;\n}\n" });
  const found = await importedDeclarations(new Set(["O"]), {
    file: "main.ts",
    bindings: [bindingOf("O", { imported: "Opts", specifier: "./lib.ts" })],
    source,
  });
  assert.deepEqual(found, [
    {
      name: "Opts",
      from: "lib.ts",
      rows: [
        { text: "export interface Opts {", line: 1 },
        { text: "  strict: boolean;", line: 2 },
        { text: "}", line: 3 },
      ],
    },
  ]);
});

test("a type named in a shown row of the same file is shown, once", async () => {
  const source = sourceOf({
    "lib.ts": "export interface Inner {\n  x: number;\n}\n\nexport interface Outer {\n  inner: Inner;\n}\n",
  });
  const found = await importedDeclarations(new Set(["Outer"]), {
    file: "main.ts",
    bindings: [bindingOf("Outer", { imported: "Outer", specifier: "./lib.ts" })],
    source,
  });
  assert.deepEqual(found, [
    {
      name: "Inner",
      from: "lib.ts",
      rows: [
        { text: "export interface Inner {", line: 1 },
        { text: "  x: number;", line: 2 },
        { text: "}", line: 3 },
      ],
    },
    {
      name: "Outer",
      from: "lib.ts",
      rows: [
        { text: "export interface Outer {", line: 5 },
        { text: "  inner: Inner;", line: 6 },
        { text: "}", line: 7 },
      ],
    },
  ]);
});

test("the step to types stops after one step", async () => {
  const source = sourceOf({
    "lib.ts": "export interface A {\n  b: B;\n}\ninterface B {\n  c: C;\n}\ninterface C {\n  n: number;\n}\n",
  });
  const found = await importedDeclarations(new Set(["A"]), {
    file: "main.ts",
    bindings: [bindingOf("A", { imported: "A", specifier: "./lib.ts" })],
    source,
  });
  assert.deepEqual(found, [
    {
      name: "A",
      from: "lib.ts",
      rows: [
        { text: "export interface A {", line: 1 },
        { text: "  b: B;", line: 2 },
        { text: "}", line: 3 },
      ],
    },
    {
      name: "B",
      from: "lib.ts",
      rows: [
        { text: "interface B {", line: 4 },
        { text: "  c: C;", line: 5 },
        { text: "}", line: 6 },
      ],
    },
  ]);
});

test("a type named only in a function body is not shown", async () => {
  const source = sourceOf({
    "lib.ts": "export interface Hidden {\n  h: number;\n}\n\nexport function make(): number {\n  const x: Hidden = { h: 1 };\n  return x.h;\n}\n",
  });
  const found = await importedDeclarations(new Set(["make"]), {
    file: "main.ts",
    bindings: [bindingOf("make", { imported: "make", specifier: "./lib.ts" })],
    source,
  });
  assert.deepEqual(found, [{ name: "make", from: "lib.ts", rows: [{ text: "export function make(): number {", line: 5 }] }]);
});

test("a missing file gives nothing", async () => {
  const found = await importedDeclarations(new Set(["Opts"]), {
    file: "main.ts",
    bindings: [bindingOf("Opts", { imported: "Opts", specifier: "./gone.ts" })],
    source: sourceOf({}),
  });
  assert.deepEqual(found, []);
});

test("a name the file does not use gives nothing", async () => {
  const source = sourceOf({ "lib.ts": "export interface Opts {\n  strict: boolean;\n}\nexport type Mode = \"a\";\n" });
  const found = await importedDeclarations(new Set(["Opts"]), {
    file: "main.ts",
    bindings: [bindingOf("Opts", { imported: "Opts", specifier: "./lib.ts" }), bindingOf("Mode", { imported: "Mode", specifier: "./lib.ts" })],
    source,
  });
  assert.deepEqual(found, [
    {
      name: "Opts",
      from: "lib.ts",
      rows: [
        { text: "export interface Opts {", line: 1 },
        { text: "  strict: boolean;", line: 2 },
        { text: "}", line: 3 },
      ],
    },
  ]);
});

test("two files come in the order of their first counted binding", async () => {
  const source = sourceOf({
    "lib.ts": "export interface Opts {\n  strict: boolean;\n}\n",
    "other.ts": "export type Mode = \"a\";\n",
  });
  const found = await importedDeclarations(new Set(["Opts", "Mode"]), {
    file: "main.ts",
    bindings: [bindingOf("Mode", { imported: "Mode", specifier: "./other.ts" }), bindingOf("Opts", { imported: "Opts", specifier: "./lib.ts" })],
    source,
  });
  assert.deepEqual(found, [
    { name: "Mode", from: "other.ts", rows: [{ text: "export type Mode = \"a\";", line: 1 }] },
    {
      name: "Opts",
      from: "lib.ts",
      rows: [
        { text: "export interface Opts {", line: 1 },
        { text: "  strict: boolean;", line: 2 },
        { text: "}", line: 3 },
      ],
    },
  ]);
});

test("a circular import is followed one file only", async () => {
  const source = sourceOf({
    "a.ts": "import { B } from \"./b.ts\";\nexport interface A {\n  b: B;\n}\n",
    "b.ts": "import { A } from \"./a.ts\";\nexport interface B {\n  a: A;\n}\n",
  });
  const found = await importedDeclarations(new Set(["A"]), {
    file: "main.ts",
    bindings: [bindingOf("A", { imported: "A", specifier: "./a.ts" })],
    source,
  });
  assert.deepEqual(found, [
    {
      name: "A",
      from: "a.ts",
      rows: [
        { text: "export interface A {", line: 2 },
        { text: "  b: B;", line: 3 },
        { text: "}", line: 4 },
      ],
    },
  ]);
});
