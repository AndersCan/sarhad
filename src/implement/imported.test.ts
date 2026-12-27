import { test } from "node:test";
import assert from "node:assert/strict";
import { importBindings, resolveImport } from "./imported.ts";

test("importBindings: a named import gives each name, an alias renames the imported one", async () => {
  const text = 'import { a, b as c } from "./x.ts";\n';
  assert.deepEqual(await importBindings("m.ts", { text }), [
    { local: "a", imported: "a", specifier: "./x.ts" },
    { local: "c", imported: "b", specifier: "./x.ts" },
  ]);
});

test("importBindings: import type and an inline type count the same as a value import", async () => {
  const text = 'import type { T } from "./t.ts";\nimport { type U, V as W } from "./u.ts";\n';
  assert.deepEqual(await importBindings("m.ts", { text }), [
    { local: "T", imported: "T", specifier: "./t.ts" },
    { local: "U", imported: "U", specifier: "./u.ts" },
    { local: "W", imported: "V", specifier: "./u.ts" },
  ]);
});

test("importBindings: a default import binds from default, alone or with named names", async () => {
  const text = 'import d from "./x.ts";\nimport e, { a } from "./y.ts";\n';
  assert.deepEqual(await importBindings("m.ts", { text }), [
    { local: "d", imported: "default", specifier: "./x.ts" },
    { local: "e", imported: "default", specifier: "./y.ts" },
    { local: "a", imported: "a", specifier: "./y.ts" },
  ]);
});

test("importBindings: a named import of default is named by its alias", async () => {
  const text = 'import { default as q } from "./q.js";\n';
  assert.deepEqual(await importBindings("m.ts", { text }), [{ local: "q", imported: "default", specifier: "./q.js" }]);
});

test("importBindings: namespace, side-effect, require and re-export statements give nothing", async () => {
  const text = [
    'import * as ns from "./ns.ts";',
    'import "./side.ts";',
    'import x = require("./z");',
    'export { r } from "./r.ts";',
    'export * from "./s.ts";',
    "",
  ].join("\n");
  assert.deepEqual(await importBindings("m.ts", { text }), []);
});

test("importBindings: single and double quotes both give the specifier as written", async () => {
  const text = "import { a } from './x';\nimport { b } from \"./y\";\n";
  assert.deepEqual(await importBindings("m.ts", { text }), [
    { local: "a", imported: "a", specifier: "./x" },
    { local: "b", imported: "b", specifier: "./y" },
  ]);
});

test("importBindings: a package specifier is returned as written", async () => {
  const text = 'import { useState } from "react";\n';
  assert.deepEqual(await importBindings("m.tsx", { text }), [{ local: "useState", imported: "useState", specifier: "react" }]);
});

test("importBindings: a .tsx file is read with the same rules", async () => {
  const text = 'import { a } from "./x";\nexport const view = <div>{a}</div>;\n';
  assert.deepEqual(await importBindings("view.tsx", { text }), [{ local: "a", imported: "a", specifier: "./x" }]);
});

test("importBindings: a .js file is read with the same rules", async () => {
  const text = 'import d, { a as b } from "./x.js";\n';
  assert.deepEqual(await importBindings("m.js", { text }), [
    { local: "d", imported: "default", specifier: "./x.js" },
    { local: "b", imported: "a", specifier: "./x.js" },
  ]);
});

test("importBindings: a syntax error elsewhere in the text keeps the imports that parse", async () => {
  const text = 'import { a } from "./x.ts";\nconst = ;\n';
  assert.deepEqual(await importBindings("m.ts", { text }), [{ local: "a", imported: "a", specifier: "./x.ts" }]);
});

test("importBindings: other languages give none, even with import-like text", async () => {
  assert.deepEqual(await importBindings("m.py", { text: "import os\nfrom x import a\n" }), []);
  assert.deepEqual(await importBindings("notes.md", { text: 'import { a } from "./x";\n' }), []);
});

test("resolveImport: a specifier not starting with ./ or ../ resolves to nothing", () => {
  const files = new Set(["react.ts", "/abs.ts"]);
  assert.equal(resolveImport("react", { from: "a/c.ts", files }), undefined);
  assert.equal(resolveImport("/abs", { from: "a/c.ts", files }), undefined);
});

test("resolveImport: a specifier leading out of the repository resolves to nothing", () => {
  assert.equal(resolveImport("../../x", { from: "a/c.ts", files: new Set(["x.ts"]) }), undefined);
  assert.equal(resolveImport("../x", { from: "c.ts", files: new Set(["x.ts"]) }), undefined);
});

test("resolveImport: the path itself wins when it is a file", () => {
  assert.equal(resolveImport("./b.js", { from: "a/c.ts", files: new Set(["a/b.js", "a/b.ts"]) }), "a/b.js");
});

test("resolveImport: a .js specifier finds the .ts file it names", () => {
  assert.equal(resolveImport("./b.js", { from: "a/c.ts", files: new Set(["a/b.ts"]) }), "a/b.ts");
  assert.equal(resolveImport("./b.jsx", { from: "a/c.ts", files: new Set(["a/b.tsx"]) }), "a/b.tsx");
  assert.equal(resolveImport("./b.mjs", { from: "a/c.ts", files: new Set(["a/b.mts"]) }), "a/b.mts");
});

test("resolveImport: a .ts swap is tried before .tsx", () => {
  const files = new Set(["a/b.tsx", "a/b.ts"]);
  assert.equal(resolveImport("./b.js", { from: "a/c.ts", files }), "a/b.ts");
});

test("resolveImport: an extensionless specifier tries the added extensions in order", () => {
  assert.equal(resolveImport("./b", { from: "a/c.ts", files: new Set(["a/b.d.ts", "a/b.js"]) }), "a/b.d.ts");
  assert.equal(resolveImport("./b", { from: "a/c.ts", files: new Set(["a/b.jsx", "a/b.js"]) }), "a/b.js");
  assert.equal(resolveImport("./b", { from: "a/c.ts", files: new Set(["a/b.cts"]) }), "a/b.cts");
});

test("resolveImport: a directory resolves to its index file", () => {
  assert.equal(resolveImport("./dir", { from: "a/c.ts", files: new Set(["a/dir/index.tsx"]) }), "a/dir/index.tsx");
  assert.equal(resolveImport("./dir", { from: "a/c.ts", files: new Set(["a/dir/index.js"]) }), "a/dir/index.js");
});

test("resolveImport: ../ and ./ segments are resolved from the importing file's folder", () => {
  assert.equal(resolveImport("../x", { from: "a/b/c.ts", files: new Set(["a/x.ts"]) }), "a/x.ts");
  assert.equal(resolveImport("./sub/../b", { from: "a/c.ts", files: new Set(["a/b.ts"]) }), "a/b.ts");
});

test("resolveImport: no candidate in files resolves to nothing", () => {
  assert.equal(resolveImport("./missing", { from: "a/c.ts", files: new Set(["a/other.ts"]) }), undefined);
});
