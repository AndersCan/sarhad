import { grammar, queryRevision } from "./lang.ts";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";

const QUERIES = [{ name: "typescript.scm", text: "(function_declaration) @definition\n" }, { name: "python.scm", text: "(function_definition) @definition\n" }];

function resolveFromRepo(specifier: string): string {
  return `/repo/node_modules/${specifier}`;
}

test("queryRevision changes when a query file changes, not when the files are listed in another order", () => {
  const revision = queryRevision(() => QUERIES);
  const byName = createHash("sha256").update("python.scm\0").update(QUERIES[1].text).update("typescript.scm\0").update(QUERIES[0].text);
  assert.equal(revision, byName.digest("hex").slice(0, 12));
  assert.equal(queryRevision(() => QUERIES.toReversed()), revision);
  const edited = QUERIES.map((file) => (file.name === "typescript.scm" ? { ...file, text: `${file.text}\n; one more line\n` } : file));
  assert.notEqual(queryRevision(() => edited), revision);
});

test("sarhad#62: a checkout loads the grammar node_modules pins, not a grammars/ build copy", () => {
  const resolved = grammar("tree-sitter-python/tree-sitter-python.wasm", { fromCheckout: true, exists: () => true, resolve: resolveFromRepo });
  assert.equal(resolved, "/repo/node_modules/tree-sitter-python/tree-sitter-python.wasm");
});

test("an installed package loads its grammars/ copy when there is one, and node_modules when there is none", () => {
  const bundled = grammar("tree-sitter-python/tree-sitter-python.wasm", { fromCheckout: false, exists: () => true, resolve: resolveFromRepo });
  assert.match(bundled, /\/grammars\/tree-sitter-python\.wasm$/);
  const missing = grammar("tree-sitter-python/tree-sitter-python.wasm", { fromCheckout: false, exists: () => false, resolve: resolveFromRepo });
  assert.equal(missing, "/repo/node_modules/tree-sitter-python/tree-sitter-python.wasm");
});
