import { claims, parseScopes } from "./scopes.ts";
import type { Change, FileChange } from "./diff.ts";
import assert from "node:assert/strict";
import { diffChanges } from "./diff.ts";
import { test } from "node:test";

/**
 * The `<top-level>` change carries optional per-part stats; they are read through this type so the
 * assertions compile whether or not the field is declared on Change yet.
 */
type Part = { changed: boolean; linesAdded: number; linesRemoved: number };
type WithParts = Change & { imports?: Part; statements?: Part };

interface TopOfOptions { before: FileChange["before"]; after: string }
interface AgentsForOptions { scopes: string }

const CART = "import { a } from \"./a.ts\";\nexport function total() { return a; }\n";
const CART_IMPORT_ADDED = "import { a } from \"./a.ts\";\nimport { b } from \"./b.ts\";\nexport function total() { return a; }\n";
const PYTHON_BASE = "import os\n\ndef f():\n    return 1\n";
const ZIG_BASE = "const std = @import(\"std\");\n\npub fn f() void {}\n";

function scopesOf(files: Record<string, string>) {
  const parsed = parseScopes(files);
  assert.equal(parsed.ok, true);
  return parsed.ok ? parsed.scopes : [];
}

async function topOf(file: string, options: TopOfOptions): Promise<WithParts> {
  const changes = await diffChanges([{ file, before: options.before, after: options.after }]);
  const top = changes.find((c) => c.path === "<top-level>");
  assert.ok(top, "expected a <top-level> change");
  return top;
}

function agentsFor(top: Change, options: AgentsForOptions): string[] {
  return claims(top, scopesOf({ "f.yaml": options.scopes })).agents;
}

test("a statement appended at top level is not claimed by an edit-list scope", async () => {
  const top = await topOf("src/cart.ts", { before: CART, after: CART + "console.log(\"x\");\n" });
  assert.deepEqual(agentsFor(top, { scopes: "src/cart.ts:\n  edit: [total]\n" }), []);
});

test("a statement appended at top level is claimed by add, append and any scopes", async () => {
  const top = await topOf("src/cart.ts", { before: CART, after: CART + "console.log(\"x\");\n" });
  assert.deepEqual(agentsFor(top, { scopes: "src/cart.ts:\n  edit: [total]\n  add: true\n" }), ["f"]);
  assert.deepEqual(agentsFor(top, { scopes: "src/cart.ts: append\n" }), ["f"]);
  assert.deepEqual(agentsFor(top, { scopes: "src/cart.ts: any\n" }), ["f"]);
});

test("an import added at top level is claimed by an edit-list scope", async () => {
  const top = await topOf("src/cart.ts", { before: CART, after: CART_IMPORT_ADDED });
  assert.deepEqual(agentsFor(top, { scopes: "src/cart.ts:\n  edit: [total]\n" }), ["f"]);
});

test("export-from lines added at top level are imports, claimed by an edit-list scope", async () => {
  const reexport = await topOf("src/cart.ts", { before: CART, after: "export { b } from \"./b.ts\";\n" + CART });
  assert.deepEqual(agentsFor(reexport, { scopes: "src/cart.ts:\n  edit: [total]\n" }), ["f"]);
  const star = await topOf("src/cart.ts", { before: CART, after: "export * from \"./c.ts\";\n" + CART });
  assert.deepEqual(agentsFor(star, { scopes: "src/cart.ts:\n  edit: [total]\n" }), ["f"]);
});

test("an import added under a scope that grants nothing is claimed by no one", async () => {
  const top = await topOf("src/cart.ts", { before: CART, after: CART_IMPORT_ADDED });
  assert.deepEqual(agentsFor(top, { scopes: "src/cart.ts:\n" }), []);
  assert.deepEqual(agentsFor(top, { scopes: "src/cart.ts: {}\n" }), []);
  assert.deepEqual(agentsFor(top, { scopes: "src/cart.ts:\n  edit: []\n" }), []);
});

test("the import-only change reports imports stats and no statement change", async () => {
  const top = await topOf("src/cart.ts", { before: CART, after: CART_IMPORT_ADDED });
  assert.ok(top.imports);
  assert.equal(top.imports.changed, true);
  assert.equal(top.imports.linesAdded, 1);
  assert.ok(top.statements);
  assert.equal(top.statements.changed, false);
});

test("a new file holding an import and a statement: no-value glob claims nothing, add claims it", async () => {
  const top = await topOf("src/new.ts", { before: null, after: "import { a } from \"./a.ts\";\nconsole.log(a);\n" });
  assert.deepEqual(agentsFor(top, { scopes: "src/**:\n" }), []);
  assert.deepEqual(agentsFor(top, { scopes: "src/**: {add: true}\n" }), ["f"]);
});

test("a new file holding only an import is claimed by an edit-list scope", async () => {
  const top = await topOf("src/new.ts", { before: null, after: "import { a } from \"./a.ts\";\n" });
  assert.deepEqual(agentsFor(top, { scopes: "src/**: {edit: [x]}\n" }), ["f"]);
});

test("python: an import added at top level is claimed by an edit-list scope", async () => {
  const after = "import os\nfrom sys import argv\n\ndef f():\n    return 1\n";
  const top = await topOf("src/m.py", { before: PYTHON_BASE, after });
  assert.deepEqual(agentsFor(top, { scopes: "src/m.py:\n  edit: [f]\n" }), ["f"]);
});

test("python: a statement added at top level needs add", async () => {
  const top = await topOf("src/m.py", { before: PYTHON_BASE, after: PYTHON_BASE + "print(\"x\")\n" });
  assert.deepEqual(agentsFor(top, { scopes: "src/m.py:\n  edit: [f]\n" }), []);
  assert.deepEqual(agentsFor(top, { scopes: "src/m.py:\n  edit: [f]\n  add: true\n" }), ["f"]);
});

test("zig: a comptime block added at top level needs add", async () => {
  const top = await topOf("src/m.zig", { before: ZIG_BASE, after: ZIG_BASE + "comptime {\n    _ = 1;\n}\n" });
  assert.deepEqual(agentsFor(top, { scopes: "src/m.zig:\n  edit: [f]\n" }), []);
  assert.deepEqual(agentsFor(top, { scopes: "src/m.zig:\n  edit: [f]\n  add: true\n" }), ["f"]);
});

test("a moved file whose top level gains code: an edit-list scope claims nothing, any on the old file with add on the new one claims it", async () => {
  const changes = await diffChanges([{ file: "src/b.ts", oldFile: "src/a.ts", before: 'console.log("side effect");\n', after: 'console.log("side effect");\n' }]);
  const top = changes.find((c) => c.path === "<top-level>");
  assert.ok(top, "expected a <top-level> change");
  assert.equal(top.type, "moved");
  assert.deepEqual(agentsFor(top, { scopes: "src/b.ts:\n  edit: [x]\n" }), []);
  assert.deepEqual(agentsFor(top, { scopes: "src/b.ts:\n  add: true\n" }), []);
  assert.deepEqual(agentsFor(top, { scopes: "src/a.ts:\n  edit: [x]\nsrc/b.ts:\n  add: true\n" }), []);
  assert.deepEqual(agentsFor(top, { scopes: "src/a.ts: any\nsrc/b.ts:\n  add: true\n" }), ["f"]);
});

test("statements cut from a file that keeps a function and moved to a new file need any there and add in the new file", async () => {
  const oldBefore = "export function keep() {}\nconsole.log(\"side effect\");\n";
  const oldAfter = "export function keep() {}\n";
  const changes = await diffChanges([
    { file: "src/a.ts", before: oldBefore, after: oldAfter },
    { file: "src/b.ts", before: null, after: 'console.log("side effect");\n' },
  ]);
  const top = changes.find((c) => c.path === "<top-level>" && c.file === "src/b.ts");
  assert.ok(top, "expected a <top-level> change for src/b.ts");
  assert.deepEqual(agentsFor(top, { scopes: "src/b.ts:\n  edit: [x]\n" }), []);
  assert.deepEqual(agentsFor(top, { scopes: "src/b.ts:\n  add: true\n" }), []);
  assert.deepEqual(agentsFor(top, { scopes: "src/a.ts:\n  edit: [x]\nsrc/b.ts:\n  add: true\n" }), []);
  assert.deepEqual(agentsFor(top, { scopes: "src/a.ts: any\nsrc/b.ts:\n  add: true\n" }), ["f"]);
});

test("swapping an import and a statement marks statements changed, so an edit-list scope does not claim it", async () => {
  const before = "import { a } from \"./a.ts\";\nfoo();\nexport function total() {}\n";
  const after = "foo();\nimport { a } from \"./a.ts\";\nexport function total() {}\n";
  const top = await topOf("src/x.ts", { before, after });
  assert.ok(top.statements);
  assert.equal(top.statements.changed, true);
  assert.deepEqual(agentsFor(top, { scopes: "src/x.ts:\n  edit: [total]\n" }), []);
});
