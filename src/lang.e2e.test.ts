import { appendFileSync, cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { join } from "node:path";
import { QUERY_REVISION } from "./lang.ts";
import { test } from "node:test";
import { tmpdir } from "node:os";

const root = fileURLToPath(new URL("..", import.meta.url));

test("sarhad#62: a checkout loads the grammar node_modules pins, not a grammars/ build copy", async () => {
  const copy = mkdtempSync(join(tmpdir(), "sarhad-grammar-"));
  try {
    cpSync(join(root, "src", "lang.ts"), join(copy, "src", "lang.ts"));
    cpSync(join(root, "queries"), join(copy, "queries"), { recursive: true });
    symlinkSync(join(root, "node_modules"), join(copy, "node_modules"));
    mkdirSync(join(copy, "grammars"));
    writeFileSync(join(copy, "grammars", "tree-sitter-python.wasm"), "stale build copy");
    const lang = await import(pathToFileURL(join(copy, "src", "lang.ts")).href);
    const python = lang.LANGS.find((entry: { id: string }) => entry.id === "python");
    assert.match(python.wasm, /node_modules\/tree-sitter-python\/tree-sitter-python\.wasm$/);
  } finally {
    rmSync(copy, { recursive: true, force: true });
  }
});

test("QUERY_REVISION changes when a query file changes", async () => {
  const copy = mkdtempSync(join(tmpdir(), "sarhad-rev-"));
  try {
    cpSync(join(root, "src", "lang.ts"), join(copy, "src", "lang.ts"));
    cpSync(join(root, "queries"), join(copy, "queries"), { recursive: true });
    symlinkSync(join(root, "node_modules"), join(copy, "node_modules"));
    const same = await import(pathToFileURL(join(copy, "src", "lang.ts")).href + "?same");
    assert.equal(same.QUERY_REVISION, QUERY_REVISION);
    appendFileSync(join(copy, "queries", "typescript.scm"), "\n; one more line\n");
    const changed = await import(pathToFileURL(join(copy, "src", "lang.ts")).href + "?changed");
    assert.notEqual(changed.QUERY_REVISION, QUERY_REVISION);
  } finally {
    rmSync(copy, { recursive: true, force: true });
  }
});
