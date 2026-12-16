import assert from "node:assert/strict";
import { test } from "node:test";
import { replanLines, replanOf } from "./replan.ts";
import type { Change } from "../diff.ts";

const base = "1a2b3c4d5e6f";

function change(over: Pick<Change, "file" | "path" | "type">): Change {
  const segments = over.path.split("::");
  return {
    top: segments[0] ?? "",
    name: segments[segments.length - 1] ?? "",
    kind: "function",
    exported: true,
    headerChanged: false,
    line: 1,
    fileCreated: false,
    newSuppressions: [],
    linesAdded: 1,
    linesRemoved: 1,
    ...over,
  };
}

const addItem = change({ file: "src/cart.ts", path: "addItem", type: "modified" });

test("same files on both sides with a pending change that claims nothing yields an empty replan", () => {
  const files = { "a.yaml": "docs/a.md: any\n" };
  assert.deepEqual(replanOf(files, { current: { ...files }, pending: [addItem] }), {
    dropped: [], added: [], changed: [], shifts: [], recordedReads: true,
  });
});

test("an agent whose file text changes is changed even when its claims do not", () => {
  const recorded = { "a.yaml": "src/cart.ts:\n  edit: [addItem]\n" };
  const current = { "a.yaml": "src/cart.ts:\n  edit: [addItem]\n\n" };
  assert.deepEqual(replanOf(recorded, { current, pending: [addItem] }), {
    dropped: [], added: [], changed: ["a"], shifts: [], recordedReads: true,
  });
});

test("an agent recorded under two scope files is dropped once, not twice", () => {
  const recorded = { "a.yaml": "docs/a.md: any\n", "a.yml": "docs/a.md: any\n" };
  const result = replanOf(recorded, { current: { "a.yaml": "docs/a.md: any\n" }, pending: [] });
  assert.deepEqual(result.dropped, []);
  assert.deepEqual(result.changed, ["a"]);
});

test("shifts from different files are sorted by file whatever the order of pending", () => {
  const recorded = { "a.yaml": "src/*.ts:\n  edit: [addItem]\n" };
  const current = { "a.yaml": "src/*.ts:\n  edit: [removeItem]\n" };
  const other = change({ file: "src/bag.ts", path: "addItem", type: "modified" });
  const result = replanOf(recorded, { current, pending: [addItem, other] });
  assert.deepEqual(result.shifts.map((shift) => shift.file), ["src/bag.ts", "src/cart.ts"]);
});

test("a change claimed by no agent on either side is not a shift", () => {
  const recorded = { "a.yaml": "docs/a.md: any\n" };
  const current = { "a.yaml": "docs/b.md: any\n" };
  assert.deepEqual(replanOf(recorded, { current, pending: [addItem] }).shifts, []);
});

test("both sides unparseable: every pending change is a shift with an empty before and after, and recordedReads is false", () => {
  const recorded = { "a.yaml": "- src/cart.ts\n" };
  const current = { "a.yaml": "- src/cart.ts\n" };
  assert.deepEqual(replanOf(recorded, { current, pending: [addItem] }), {
    dropped: [], added: [], changed: [],
    shifts: [{ file: "src/cart.ts", path: "addItem", before: [], after: [] }],
    recordedReads: false,
  });
});

// A recorded plan that does not parse judged nothing; a pending change the new plan leaves unclaimed goes from unreadable to CREEP, and the replan must say so.
const bChange: Change = {
  file: "src/b.ts", path: "b", top: "b", name: "b", type: "modified", kind: "variable", exported: true,
  headerChanged: false, line: 1, fileCreated: false, newSuppressions: [], linesAdded: 1, linesRemoved: 1,
};

test("an unparseable record lists a pending change the new plan leaves unclaimed as unreadable -> CREEP", () => {
  const replan = replanOf({ "a.yaml": "- src/a.ts\n" }, { current: { "a.yaml": "src/a.ts: any\n" }, pending: [bChange] });
  assert.deepEqual(replanLines(replan, { base: "1a2b3c4d5e6f", count: 1 }), [
    "scopes replaced on base 1a2b3c4d5e6f (replan 1): dropped none; added none; changed a",
    "  src/b.ts::b: unreadable -> CREEP",
  ]);
});

test("the no-change line is the second line when there are no shifts", () => {
  const replan = { dropped: ["a"], added: [], changed: [], shifts: [], recordedReads: true };
  assert.deepEqual(replanLines(replan, { base, count: 3 }), [
    "scopes replaced on base 1a2b3c4d5e6f (replan 3): dropped a; added none; changed none",
    "no pending change changes its claim",
  ]);
});

test("an unreadable before side with a non-empty before list still prints its agents", () => {
  const replan = {
    dropped: [], added: [], changed: [],
    shifts: [{ file: "src/cart.ts", path: "addItem", before: ["a"], after: [] }],
    recordedReads: false,
  };
  assert.deepEqual(replanLines(replan, { base, count: 1 }), [
    "scopes replaced on base 1a2b3c4d5e6f (replan 1): dropped none; added none; changed none",
    "  src/cart.ts::addItem: a -> CREEP",
  ]);
});
