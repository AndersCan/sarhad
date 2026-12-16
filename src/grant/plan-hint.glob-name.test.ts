import assert from "node:assert/strict";
import { test } from "node:test";
import { parseScopes } from "../scopes.ts";
import { type HintRow, planHints } from "./plan-hint.ts";

interface CreepRowOptions {
  path: string;
  suspect: string;
}

interface HintsForOptions {
  rows: HintRow[];
  files: Record<string, string>;
}

// Every required Change field is filled; a CREEP row names its suspect.
function creepRow(file: string, options: CreepRowOptions): HintRow {
  return {
    file,
    path: options.path,
    name: options.path,
    top: options.path,
    kind: "function",
    type: "modified",
    exported: true,
    headerChanged: false,
    line: 1,
    fileCreated: false,
    newSuppressions: [],
    linesAdded: 1,
    linesRemoved: 0,
    agents: [],
    creep: true,
    why: "",
    suspect: options.suspect,
  };
}

function hintsFor(options: HintsForOptions) {
  const parsed = parseScopes(options.files);
  if (!parsed.ok) assert.fail(parsed.message);
  return planHints(options.rows, { scopes: parsed.scopes, scopeFiles: Object.keys(options.files), containers: [] });
}

test("no hint for a CREEP file whose name holds ? since a scope glob would also claim its wildcard siblings", () => {
  const hints = hintsFor({
    rows: [creepRow("src/what?.ts", { path: "Line", suspect: "fill-cart" })],
    files: { "fill-cart.yaml": '"src/**": { edit: [Other] }' },
  });
  assert.deepEqual(hints, []);
});

test("no hint for a CREEP file whose name holds * since a scope glob would also claim its wildcard siblings", () => {
  const hints = hintsFor({
    rows: [creepRow("src/what*.ts", { path: "Line", suspect: "fill-cart" })],
    files: { "fill-cart.yaml": '"src/**": { edit: [Other] }' },
  });
  assert.deepEqual(hints, []);
});

test("control: a CREEP file with no glob characters still gets its hint under the same scope", () => {
  const hints = hintsFor({
    rows: [creepRow("src/what.ts", { path: "Line", suspect: "fill-cart" })],
    files: { "fill-cart.yaml": '"src/**": { edit: [Other] }' },
  });
  assert.deepEqual(
    hints.map((hint) => [hint.file, hint.agent, hint.action, hint.edit]),
    [["src/what.ts", "fill-cart", "add", ["Line"]]],
  );
});
