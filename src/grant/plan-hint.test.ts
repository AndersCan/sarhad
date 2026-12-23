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

test("each agent's hint keeps the scope file name it was recorded under, .yml or .yaml", () => {
  const hints = hintsFor({
    rows: [
      creepRow("src/cart.ts", { path: "Line", suspect: "fill-cart" }),
      creepRow("src/ship.ts", { path: "Quote", suspect: "ship-order" }),
    ],
    files: {
      "fill-cart.yml": '"src/cart.ts": { edit: [total] }',
      "ship-order.yaml": '"src/ship.ts": { edit: [total] }',
    },
  });
  assert.deepEqual(
    hints.map((hint) => [hint.file, hint.agent, hint.scopeFile, hint.action]),
    [
      ["src/cart.ts", "fill-cart", "fill-cart.yml", "set"],
      ["src/ship.ts", "ship-order", "ship-order.yaml", "set"],
    ],
  );
});

test("a set hint on a rule with add patterns gains only the edit name and keeps the patterns", () => {
  const hints = hintsFor({
    rows: [creepRow("src/cart.ts", { path: "Line", suspect: "fill-cart" })],
    files: { "fill-cart.yaml": '"src/cart.ts": { edit: [total], add: ["x*"] }' },
  });
  assert.equal(hints.length, 1);
  const [hint] = hints;
  assert.equal(hint?.action, "set");
  assert.deepEqual(hint?.edit, ["Line"]);
  assert.deepEqual(hint?.add, []);
  assert.ok(hint?.entry.includes('add: ["x*"]'), hint?.entry);
});

test("a container scope that already edits the file drops the case-1 hint", () => {
  const files = { "fill-cart.yaml": "src/cart.ts: { edit: [total] }" };
  const rows = [creepRow("src/cart.ts", { path: "Line", suspect: "fill-cart" })];
  const parsed = parseScopes(files);
  if (!parsed.ok) assert.fail(parsed.message);
  const containerScopes = parseScopes({ "p.yaml": "src/cart.ts: { edit: [Line] }" });
  if (!containerScopes.ok) assert.fail(containerScopes.message);
  const plain = planHints(rows, { scopes: parsed.scopes, scopeFiles: Object.keys(files), containers: [] });
  assert.equal(plain.length, 1);
  const withContainer = planHints(rows, { scopes: parsed.scopes, scopeFiles: Object.keys(files), containers: containerScopes.scopes });
  assert.deepEqual(withContainer, []);
});

test("no hint when the agent has both .yaml and .yml scope files, since start reads neither reliably", () => {
  const parsed = parseScopes({ "fill-cart.yaml": '"src/cart.ts": { edit: [total] }' });
  if (!parsed.ok) assert.fail(parsed.message);
  const hints = planHints([creepRow("src/cart.ts", { path: "Line", suspect: "fill-cart" })], {
    scopes: parsed.scopes,
    scopeFiles: ["fill-cart.yaml", "fill-cart.yml"],
    currentScopeFiles: ["fill-cart.yaml", "fill-cart.yml"],
    containers: [],
  });
  assert.deepEqual(hints, []);
});

test("a recorded x.yaml renamed to x.yml keeps the hint, naming x.yml", () => {
  const parsed = parseScopes({ "fill-cart.yaml": '"src/cart.ts": { edit: [total] }' });
  if (!parsed.ok) assert.fail(parsed.message);
  const hints = planHints([creepRow("src/cart.ts", { path: "Line", suspect: "fill-cart" })], {
    scopes: parsed.scopes,
    scopeFiles: ["fill-cart.yml", "fill-cart.yaml"],
    currentScopeFiles: ["fill-cart.yml"],
    containers: [],
  });
  assert.equal(hints.length, 1);
  assert.equal(hints[0].scopeFile, "fill-cart.yml");
});

test("a new test file's hint is the bare any form, not a name list", () => {
  const hints = hintsFor({
    rows: [
      { ...creepRow("src/new.test.ts", { path: "one", suspect: "fill-cart" }), type: "added", fileCreated: true },
      { ...creepRow("src/new.test.ts", { path: "two", suspect: "fill-cart" }), type: "added", fileCreated: true },
    ],
    files: { "fill-cart.yaml": '"src/*.test.ts": { edit: [helper] }' },
  });
  assert.deepEqual(
    hints.map((hint) => [hint.file, hint.action, hint.entry]),
    [["src/new.test.ts", "add", "src/new.test.ts: any"]],
  );
});

test("a new file with .spec. in the middle of its name is no test file, so its hint names the new export", () => {
  const hints = hintsFor({
    rows: [{ ...creepRow("src/config.spec.helpers.ts", { path: "one", suspect: "fill-cart" }), type: "added", fileCreated: true }],
    files: { "fill-cart.yaml": '"src/*.ts": { edit: [helper] }' },
  });
  assert.deepEqual(hints.map((hint) => hint.entry), ['src/config.spec.helpers.ts: { edit: [], add: ["one*"] }']);
});
