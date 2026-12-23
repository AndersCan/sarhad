import { claims, parseScopes } from "./scopes.ts";
import type { FileChange } from "./diff.ts";
import assert from "node:assert/strict";
import { diffChanges } from "./diff.ts";
import { test } from "node:test";

const FUNCTION_SOURCE = "export function a() {\n  const x = 1;\n  return x;\n}\n";
const TOP_LEVEL_SOURCE = "import { a } from \"./a.ts\";\nconsole.log(1);\n";

interface AgentsForOptions {
  path: string;
  /** The text of agent f's scope file. */
  scopes: string;
}

/** The agents that claim the changed entity `options.path`. */
async function agentsFor(fcs: FileChange[], options: AgentsForOptions): Promise<string[]> {
  const changes = await diffChanges(fcs);
  const change = changes.find((row) => row.path === options.path);
  assert.ok(change, "expected the row");
  const parsed = parseScopes({ "f.yaml": options.scopes });
  assert.ok(parsed.ok);
  return claims(change, parsed.scopes).agents;
}

test("a deleted entity of a moved file is judged at the old path", async () => {
  const fcs = [{ file: "src/mine.ts", oldFile: "src/other.ts", before: "export const a = 1;\nexport const b = 2;\n", after: "export const a = 1;\n" }];
  assert.deepEqual(await agentsFor(fcs, { path: "b", scopes: "src/mine.ts:\n  edit: [b]\n" }), []);
  assert.deepEqual(await agentsFor(fcs, { path: "b", scopes: "src/other.ts:\n  edit: [b]\n" }), ["f"]);
});

test("a whole-file move under a scope that grants nothing is not claimed", async () => {
  const fcs = [{ file: "src/b.json", oldFile: "src/a.json", before: "{\"a\":1}\n", after: "{\"a\":1}\n" }];
  assert.deepEqual(await agentsFor(fcs, { path: "<file>", scopes: "\"src/**\": {}\n" }), []);
  assert.deepEqual(await agentsFor(fcs, { path: "<file>", scopes: "\"src/**\": any\n" }), ["f"]);
});

test("a moved top-level part is also judged at the old file", async () => {
  const fcs = [{ file: "src/mine.ts", oldFile: "src/other.ts", before: TOP_LEVEL_SOURCE, after: TOP_LEVEL_SOURCE }];
  assert.deepEqual(await agentsFor(fcs, { path: "<top-level>", scopes: "src/mine.ts: any\n" }), []);
  assert.deepEqual(await agentsFor(fcs, { path: "<top-level>", scopes: "src/**: any\n" }), ["f"]);
});

test("an entity of a renamed file with a comment-only edit is judged at the old path", async () => {
  const fcs = [{ file: "src/mine.ts", oldFile: "src/other.ts", before: FUNCTION_SOURCE, after: FUNCTION_SOURCE.replace("return x;", "return x; // why") }];
  assert.deepEqual(await agentsFor(fcs, { path: "a", scopes: "src/mine.ts: any\n" }), []);
  assert.deepEqual(await agentsFor(fcs, { path: "a", scopes: "src/**: any\n" }), ["f"]);
});

test("a moved file with comment-only old side is judged at the old path", async () => {
  const fcs = [{ file: "src/mine.ts", oldFile: "src/other.ts", before: "// note\n", after: "export const a = 1;\n" }];
  assert.deepEqual(await agentsFor(fcs, { path: "<file>", scopes: "src/mine.ts: any\n" }), []);
});

test("an entity moved with its file stays claimed by one agent with any, or with edit and add", async () => {
  const fcs = [{ file: "src/mine.ts", oldFile: "src/other.ts", before: FUNCTION_SOURCE, after: FUNCTION_SOURCE.replace("= 1", "= 9") }];
  assert.deepEqual(await agentsFor(fcs, { path: "a", scopes: "src/**: any\n" }), ["f"]);
  assert.deepEqual(await agentsFor(fcs, { path: "a", scopes: "src/**:\n  edit: [a]\n  add: true\n" }), ["f"]);
});
