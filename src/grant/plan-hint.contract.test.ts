import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChangeType } from "../diff.ts";
import { parseScopes } from "../scopes.ts";
import { type HintRow, type PlanHint, planHintLine, planHints } from "./plan-hint.ts";

type RowOptions = {
  path: string;
  type?: ChangeType;
  name?: string;
  top?: string;
  file?: string;
  creep?: boolean;
  suspect?: string;
  why?: string;
  agents?: string[];
  oldPath?: string;
  oldFile?: string;
};

// Every required Change field is filled; CREEP rows are given their suspect, other rows none.
function row(options: RowOptions): HintRow {
  const parts = options.path.split("::");
  const leaf = parts[parts.length - 1] ?? options.path;
  return {
    file: options.file ?? "src/cart.ts",
    path: options.path,
    name: options.name ?? leaf,
    top: options.top ?? parts[0] ?? options.path,
    kind: "function",
    type: options.type ?? "modified",
    exported: true,
    headerChanged: false,
    line: 1,
    fileCreated: false,
    newSuppressions: [],
    linesAdded: 1,
    linesRemoved: 0,
    agents: options.agents ?? [],
    creep: options.creep ?? false,
    why: options.why ?? "",
    ...(options.suspect === undefined ? {} : { suspect: options.suspect }),
    ...(options.oldPath === undefined ? {} : { oldTop: options.oldPath?.split("::")[0],
    oldPath: options.oldPath }),
    ...(options.oldFile === undefined ? {} : { oldFile: options.oldFile }),
  };
}

function hintsFor(rows: HintRow[], files: Record<string, string>): PlanHint[] {
  const parsed = parseScopes(files);
  if (!parsed.ok) assert.fail(parsed.message);
  return planHints(rows, { scopes: parsed.scopes, scopeFiles: Object.keys(files), containers: [] });
}

const cartFill = { "fill-cart.yaml": '"src/cart.ts": { edit: [total] }' };
const creepLine = row({ path: "Line", type: "modified", creep: true, suspect: "fill-cart", why: "" });
const creepLineNote = row({ path: "Line::note", type: "added", creep: false, why: "see container" });
const creepSum = row({ path: "sumCents", type: "added", creep: true, suspect: "fill-cart" });

const case1Hint: PlanHint = {
  file: "src/cart.ts",
  agent: "fill-cart",
  scopeFile: "fill-cart.yaml",
  action: "set",
  edit: ["Line"],
  add: ["sumCents*"],
  entry: 'src/cart.ts: { edit: [total, Line], add: ["sumCents*"] }',
};

// Rule 1: set, edit and add gains; Line::note adds nothing new.
test("CREEP rows give a set hint with merged edit and add entry", () => {
  assert.deepEqual(hintsFor([creepLine, creepLineNote, creepSum], cartFill), [case1Hint]);
});

// Rule 1 (action): a glob that is not the file path gives an add entry holding only gains.
test("a glob scope gives an add hint keyed by the file, holding only gains", () => {
  const files = { "fill-cart.yaml": '"src/**": { edit: [total] }' };
  assert.deepEqual(hintsFor([creepLine], files), [
    { file: "src/cart.ts", agent: "fill-cart", scopeFile: "fill-cart.yaml", action: "add", edit: ["Line"], add: [], entry: "src/cart.ts: { edit: [Line] }" },
  ]);
});

// Rule 1: at least one CREEP row with a suspect is needed; a file with a single non-CREEP row gets no hint.
test("a file with no CREEP row gets no hint", () => {
  assert.deepEqual(hintsFor([creepLineNote], cartFill), []);
});

// Rule 1: every CREEP row of the file must have the same suspect.
test("two different suspects in one file give no hint", () => {
  const files = { ...cartFill, "other.yaml": '"src/cart.ts": { edit: [total] }' };
  const rows = [creepLine, row({ path: "sumCents", type: "added", creep: true, suspect: "other" })];
  assert.deepEqual(hintsFor(rows, files), []);
});

// Rule 1: a CREEP row with no suspect does not give the file a hint.
test("a CREEP row with no suspect gives no hint", () => {
  assert.deepEqual(hintsFor([row({ path: "Line", type: "modified", creep: true })], cartFill), []);
});

// Rule 2: a nested agent (a dot in its name) never gets a hint.
test("a nested agent name gets no hint", () => {
  const files = { "a.b.yaml": '"src/cart.ts": { edit: [total] }' };
  assert.deepEqual(hintsFor([row({ path: "Line", type: "modified", creep: true, suspect: "a.b" })], files), []);
});

// Rule 2: the suspect must have exactly one scope matching the file.
test("a suspect with no scope matching the file gets no hint", () => {
  const files = { "fill-cart.yaml": '"src/other.ts": { edit: [total] }' };
  assert.deepEqual(hintsFor([creepLine], files), []);
});

// Rule 2: the suspect must have exactly one scope matching the file; two matching scopes give no hint.
test("a suspect with two scopes matching the file gets no hint", () => {
  const files = { "fill-cart.yaml": '"src/cart.ts": { edit: [total] }\n"src/**": { edit: [other] }' };
  assert.deepEqual(hintsFor([creepLine], files), []);
});

// Rule 2: an append scope is never widened.
test("an append scope gets no hint", () => {
  const files = { "fill-cart.yaml": '"src/cart.ts": append' };
  assert.deepEqual(hintsFor([creepLine], files), []);
});

// Rule 3: a CREEP row that is moved blocks the file.
test("a moved CREEP row gives no hint", () => {
  const rows = [row({ path: "sumCents", type: "moved", creep: true, suspect: "fill-cart", oldFile: "src/old.ts" })];
  assert.deepEqual(hintsFor(rows, cartFill), []);
});

// Rule 3: a CREEP row that is deleted blocks the file.
test("a deleted CREEP row gives no hint", () => {
  const rows = [row({ path: "sumCents", type: "deleted", creep: true, suspect: "fill-cart" })];
  assert.deepEqual(hintsFor(rows, cartFill), []);
});

// Rule 1: top-level statements are named in the edit list, whatever the row's type, never as an add pattern.
for (const type of ["added", "modified"] as const) {
  test(`a CREEP row at <top-level>, ${type}, gains the edit name <top-level>`, () => {
    const hints = hintsFor([row({ path: "<top-level>", type, creep: true, suspect: "fill-cart" })], cartFill);
    assert.deepEqual(hints, [
      { file: "src/cart.ts", agent: "fill-cart", scopeFile: "fill-cart.yaml", action: "set", edit: ["<top-level>"], add: [], entry: 'src/cart.ts: { edit: [total, "<top-level>"] }' },
    ]);
  });
}

// Rule 3: a CREEP row that is deleted blocks the file, <top-level> included.
test("a deleted CREEP row at <top-level> gives no hint", () => {
  assert.deepEqual(hintsFor([row({ path: "<top-level>", type: "deleted", creep: true, suspect: "fill-cart" })], cartFill), []);
});

// Following the hint must not make `sarhad scopes` fail.
test("no hint names <top-level> when another agent's scope already does", () => {
  const files = { ...cartFill, "other.yaml": '"src/cart.ts": { edit: ["<top-level>"] }' };
  assert.deepEqual(hintsFor([row({ path: "<top-level>", type: "modified", creep: true, suspect: "fill-cart" })], files), []);
});

// Rule 3: a CREEP row whose path is <file> blocks the file.
test("a CREEP row at <file> gives no hint", () => {
  const rows = [row({ path: "<file>", name: "<file>", top: "<file>", type: "added", creep: true, suspect: "fill-cart" })];
  assert.deepEqual(hintsFor(rows, cartFill), []);
});

// Rule 4: an add pattern whose name holds whitespace is invalid, so no hint.
test("a new name with whitespace gives no hint", () => {
  const rows = [row({ path: "sum Cents", type: "added", creep: true, suspect: "fill-cart" })];
  assert.deepEqual(hintsFor(rows, cartFill), []);
});

// Rule 4: an add pattern whose name holds ? is invalid, so no hint.
test("a new name with ? gives no hint", () => {
  const rows = [row({ path: "sum?", type: "added", creep: true, suspect: "fill-cart" })];
  assert.deepEqual(hintsFor(rows, cartFill), []);
});

// Rule 5: six gains (more than MAX_GAINED) give no hint.
test("six gained names give no hint", () => {
  const rows = ["n1", "n2", "n3", "n4", "n5", "n6"].map((name) => row({ path: name, type: "added", creep: true, suspect: "fill-cart" }));
  assert.deepEqual(hintsFor(rows, cartFill), []);
});

// Rule 5: exactly five gains (MAX_GAINED) still give a hint.
test("exactly five gained names still give a hint", () => {
  const rows = ["n1", "n2", "n3", "n4", "n5"].map((name) => row({ path: name, type: "added", creep: true, suspect: "fill-cart" }));
  assert.deepEqual(hintsFor(rows, cartFill), [
    {
      file: "src/cart.ts",
      agent: "fill-cart",
      scopeFile: "fill-cart.yaml",
      action: "set",
      edit: [],
      add: ["n1*", "n2*", "n3*", "n4*", "n5*"],
      entry: 'src/cart.ts: { edit: [total], add: ["n1*", "n2*", "n3*", "n4*", "n5*"] }',
    },
  ]);
});

// Rule 6: an edit name the rule already holds is not gained; no gain at all gives no hint.
test("an edit name already held is not gained, so no gain gives no hint", () => {
  const files = { "fill-cart.yaml": '"src/cart.ts": { edit: [total, Line] }' };
  assert.deepEqual(hintsFor([creepLine], files), []);
});

// Rule 6: an add pattern the rule already holds is not gained; only the new one is added.
test("an add pattern already held is not gained again", () => {
  const files = { "fill-cart.yaml": '"src/cart.ts": { edit: [total], add: ["x*"] }' };
  assert.deepEqual(hintsFor([creepSum], files), [
    {
      file: "src/cart.ts",
      agent: "fill-cart",
      scopeFile: "fill-cart.yaml",
      action: "set",
      edit: [],
      add: ["sumCents*"],
      entry: 'src/cart.ts: { edit: [total], add: ["x*", "sumCents*"] }',
    },
  ]);
});

// Rule 6: add true is kept as is when an edit name is gained.
test("add true is kept as is when an edit name is gained", () => {
  const files = { "fill-cart.yaml": '"src/cart.ts": { edit: [total], add: true }' };
  assert.deepEqual(hintsFor([creepLine], files), [
    { file: "src/cart.ts", agent: "fill-cart", scopeFile: "fill-cart.yaml", action: "set", edit: ["Line"], add: [], entry: "src/cart.ts: { edit: [total, Line], add: true }" },
  ]);
});

// Gains: a renamed row adds the old top-level name and the new one.
test("a renamed CREEP row gains the old and the new top-level names", () => {
  const rows = [row({ path: "newName", type: "renamed", creep: true, suspect: "fill-cart", oldPath: "oldName", oldFile: "src/cart.ts" })];
  assert.deepEqual(hintsFor(rows, cartFill), [
    { file: "src/cart.ts", agent: "fill-cart", scopeFile: "fill-cart.yaml", action: "set", edit: ["oldName", "newName"], add: [], entry: "src/cart.ts: { edit: [total, oldName, newName] }" },
  ]);
});

// Gains: an added row with :: in its path adds its top-level name to edit.
test("an added CREEP row nested under a top-level name gains that name", () => {
  const rows = [row({ path: "Line::note", type: "added", creep: true, suspect: "fill-cart" })];
  assert.deepEqual(hintsFor(rows, cartFill), [
    { file: "src/cart.ts", agent: "fill-cart", scopeFile: "fill-cart.yaml", action: "set", edit: ["Line"], add: [], entry: "src/cart.ts: { edit: [total, Line] }" },
  ]);
});

// Gains: a see-container row that is added with no :: adds its name pattern.
test("a see-container added row with no :: gains a name pattern", () => {
  const rows = [creepLine, row({ path: "Helper", type: "added", creep: false, why: "see container" })];
  assert.deepEqual(hintsFor(rows, cartFill), [
    {
      file: "src/cart.ts",
      agent: "fill-cart",
      scopeFile: "fill-cart.yaml",
      action: "set",
      edit: ["Line"],
      add: ["Helper*"],
      entry: 'src/cart.ts: { edit: [total, Line], add: ["Helper*"] }',
    },
  ]);
});

// Verification: a widened claim that a CREEP row would share with another agent drops the hint.
test("a hint whose widened entry changes another row's claims is dropped", () => {
  const files = {
    "fill-cart.yaml": '"src/cart.ts": { edit: [total] }',
    "other.yaml": '"src/cart.ts": { add: ["sumCents*"] }',
  };
  const rows = [creepSum];
  assert.deepEqual(hintsFor(rows, files), []);
});

// Output: no rows, no hints.
test("empty rows give no hints", () => {
  assert.deepEqual(hintsFor([], cartFill), []);
});

// Output: one hint per file, in the order files first appear in rows.
test("hints come in the order the files first appear", () => {
  const files = {
    "fill-cart.yaml": '"src/cart.ts": { edit: [total] }\n"src/tax.ts": { edit: [rate] }',
  };
  const rows = [creepSum, row({ file: "src/tax.ts", path: "Rate", type: "modified", creep: true, suspect: "fill-cart" })];
  assert.deepEqual(hintsFor(rows, files), [
    { file: "src/cart.ts", agent: "fill-cart", scopeFile: "fill-cart.yaml", action: "set", edit: [], add: ["sumCents*"], entry: 'src/cart.ts: { edit: [total], add: ["sumCents*"] }' },
    { file: "src/tax.ts", agent: "fill-cart", scopeFile: "fill-cart.yaml", action: "set", edit: ["Rate"], add: [], entry: "src/tax.ts: { edit: [rate, Rate] }" },
  ]);
});

// scopeFile: a recorded .yml scope file is named as recorded.
test("a .yml scope file is named as recorded", () => {
  const files = { "fill-cart.yml": '"src/cart.ts": { edit: [total] }' };
  assert.deepEqual(hintsFor([creepLine, creepLineNote, creepSum], files), [{ ...case1Hint, scopeFile: "fill-cart.yml" }]);
});

// planHintLine: the exact text for the set hint of case 1.
test("planHintLine prints the set hint exactly", () => {
  assert.equal(
    planHintLine(case1Hint, { repo: "/r" }),
    "  plan hint (planner only; an editing agent must not edit .scopes or run start): if fill-cart's recorded scope was too narrow, set src/cart.ts: { edit: [total, Line], add: [\"sumCents*\"] } in .scopes/fill-cart.yaml, then run 'sarhad start --replan /r'",
  );
});

// planHintLine: the add action word is printed as given.
test("planHintLine prints the add action as given", () => {
  const hint: PlanHint = { file: "src/cart.ts", agent: "fill-cart", scopeFile: "fill-cart.yaml", action: "add", edit: ["Line"], add: [], entry: "src/cart.ts: { edit: [Line] }" };
  assert.equal(
    planHintLine(hint, { repo: "/r" }),
    "  plan hint (planner only; an editing agent must not edit .scopes or run start): if fill-cart's recorded scope was too narrow, add src/cart.ts: { edit: [Line] } in .scopes/fill-cart.yaml, then run 'sarhad start --replan /r'",
  );
});

/**
 * UNDECIDED: the contract does not say what happens when a suspect's scope file is not among options.scopeFiles.
 * UNDECIDED: for a rule with add: false and gained patterns, the contract says "its patterns as recorded, then the gained ones", but false has no patterns; the add value written is not stated.
 */
