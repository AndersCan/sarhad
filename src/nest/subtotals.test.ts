import assert from "node:assert/strict";
import { test } from "node:test";
import { parseScopes, type Scope } from "../scopes.ts";
import { subtotalLines, type SubtotalRow, subtotalsOf } from "./subtotals.ts";

function scopesOf(files: Record<string, string>): Scope[] {
  const parsed = parseScopes(files);
  if (!parsed.ok) assert.fail(parsed.message);
  return parsed.scopes;
}

interface RowOptions {
  agents: string[];
  creep?: boolean;
  oldFile?: string;
}

function row(file: string, options: RowOptions): SubtotalRow {
  const { agents, creep = false, oldFile } = options;
  return oldFile === undefined ? { file, agents, creep } : { file, agents, creep, oldFile };
}

test("with no containers there are no parts, and every CREEP row and error is outside", () => {
  const rows = [row("src/x.ts", { agents: ["a"], creep: true }), row("src/y.ts", { agents: ["a"] })];
  const result = subtotalsOf(rows, { scopes: [], containers: new Set(), errors: [{ file: "src/z.ts" }] });
  assert.deepEqual(result, { parts: [], outside: { creep: 1, errors: 1 } });
});

test("a row claimed by several agents below one container counts there once", () => {
  const scopes = scopesOf({ "a.b.yaml": "src/**: any\n", "a.c.yaml": "src/**: any\n", "a.yaml": "docs/**: any\n" });
  const rows = [row("src/x.ts", { agents: ["a.b", "a.c"] })];
  const result = subtotalsOf(rows, { scopes, containers: new Set(["a"]), errors: [] });
  assert.deepEqual(result.parts, [{ agent: "a", changes: 1, creep: 0, errors: 0 }]);
});

test("a row that is not CREEP counts only in changes, and a CREEP row only in creep", () => {
  const scopes = scopesOf({ "a.b.yaml": "src/**: any\n" });
  const rows = [row("src/x.ts", { agents: ["a.b"] }), row("src/x.ts", { agents: ["a.b"], creep: true })];
  const result = subtotalsOf(rows, { scopes, containers: new Set(["a"]), errors: [] });
  assert.deepEqual(result.parts, [{ agent: "a", changes: 1, creep: 1, errors: 0 }]);
  assert.deepEqual(result.outside, { creep: 0, errors: 0 });
});

test("agent names nest by whole dotted parts: a holds a.b, never ab", () => {
  const scopes = scopesOf({ "a.b.yaml": "src/**: any\n", "ab.yaml": "lib/**: any\n" });
  const rows = [row("lib/x.ts", { agents: ["ab"] })];
  const result = subtotalsOf(rows, { scopes, containers: new Set(["a"]), errors: [{ file: "lib/x.ts" }] });
  assert.deepEqual(result, { parts: [{ agent: "a", changes: 0, creep: 0, errors: 0 }], outside: { creep: 0, errors: 1 } });
});

test("parts come in dotted-part name order, so a parent precedes its agents", () => {
  const containers = new Set(["a-1", "a.b.c", "a.b", "a"]);
  const result = subtotalsOf([], { scopes: [], containers, errors: [] });
  assert.deepEqual(result.parts.map((part) => part.agent), ["a", "a.b", "a.b.c", "a-1"]);
});

test("a CREEP row counts in a part when either its file or its old file matches", () => {
  const scopes = scopesOf({ "a.b.yaml": "src/**: any\n" });
  const rows = [row("lib/new.ts", { agents: ["a.b"], creep: true, oldFile: "src/old.ts" })];
  const result = subtotalsOf(rows, { scopes, containers: new Set(["a"]), errors: [] });
  assert.deepEqual(result, { parts: [{ agent: "a", changes: 0, creep: 1, errors: 0 }], outside: { creep: 0, errors: 0 } });
});

test("a CREEP row matching no part's globs is outside", () => {
  const scopes = scopesOf({ "a.b.yaml": "src/**: any\n" });
  const rows = [row("lib/x.ts", { agents: ["a.b"], creep: true })];
  const result = subtotalsOf(rows, { scopes, containers: new Set(["a"]), errors: [] });
  assert.deepEqual(result, { parts: [{ agent: "a", changes: 0, creep: 0, errors: 0 }], outside: { creep: 1, errors: 0 } });
});

test("errors count in each part whose globs match the file, and the rest are outside", () => {
  const scopes = scopesOf({ "a.yaml": "docs/**: any\n", "a.b.yaml": "src/**: any\n" });
  const errors = [{ file: "docs/x.md" }, { file: "src/y.ts" }, { file: "lib/z.ts" }];
  const result = subtotalsOf([], { scopes, containers: new Set(["a"]), errors });
  assert.deepEqual(result, { parts: [{ agent: "a", changes: 0, creep: 0, errors: 2 }], outside: { creep: 0, errors: 1 } });
});

test("a container's own scopes count beside those of agents below it", () => {
  const scopes = scopesOf({ "a.yaml": "docs/**: any\n" });
  const result = subtotalsOf([], { scopes, containers: new Set(["a"]), errors: [{ file: "docs/x.md" }] });
  assert.deepEqual(result.parts, [{ agent: "a", changes: 0, creep: 0, errors: 1 }]);
});

test("subtotalLines is empty when there are no parts, even with outside findings", () => {
  assert.deepEqual(subtotalLines({ parts: [], outside: { creep: 2, errors: 1 } }), []);
});

test("subtotalLines prints each part with singular and plural counts and two spaces per dot", () => {
  const subtotals = {
    parts: [
      { agent: "a", changes: 1, creep: 0, errors: 1 },
      { agent: "a.b", changes: 3, creep: 2, errors: 0 },
      { agent: "a.b.c", changes: 0, creep: 1, errors: 2 },
    ],
    outside: { creep: 0, errors: 0 },
  };
  assert.deepEqual(subtotalLines(subtotals), [
    "a: 1 change, 0 CREEP, 1 new error",
    "  a.b: 3 changes, 2 CREEP, 0 new errors",
    "    a.b.c: 0 changes, 1 CREEP, 2 new errors",
  ]);
});

test("subtotalLines adds the outside line only when outside holds something", () => {
  const part = { agent: "a", changes: 0, creep: 0, errors: 0 };
  assert.deepEqual(subtotalLines({ parts: [part], outside: { creep: 0, errors: 0 } }), ["a: 0 changes, 0 CREEP, 0 new errors"]);
  assert.deepEqual(subtotalLines({ parts: [part], outside: { creep: 1, errors: 1 } }), [
    "a: 0 changes, 0 CREEP, 0 new errors",
    "outside every part: 1 CREEP, 1 new error",
  ]);
});
