import assert from "node:assert/strict";
import { test } from "node:test";
import { type Replan, replanLines, replanOf } from "./replan.ts";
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

test("a scope file renamed from a.yaml to a.yml with the same text is not listed as changed", () => {
  assert.deepEqual(replanOf({ "a.yaml": "src/a.ts: any\n" }, { current: { "a.yml": "src/a.ts: any\n" }, pending: [] }), {
    dropped: [], added: [], changed: [], shifts: [], recordedReads: true,
  });
});

test("a recorded agent with no current scope file is dropped", () => {
  const recorded = { "a.yaml": "src/a.ts: any\n", "b.yaml": "docs/b.md: any\n" };
  assert.deepEqual(replanOf(recorded, { current: { "a.yaml": "src/a.ts: any\n" }, pending: [] }), {
    dropped: ["b"], added: [], changed: [], shifts: [], recordedReads: true,
  });
});

test("a current scope file with no recorded counterpart is added", () => {
  const recorded = { "a.yaml": "src/a.ts: any\n" };
  const current = { "a.yaml": "src/a.ts: any\n", "b.yaml": "docs/b.md: any\n" };
  assert.deepEqual(replanOf(recorded, { current, pending: [] }), {
    dropped: [], added: ["b"], changed: [], shifts: [], recordedReads: true,
  });
});

test("an agent whose scope file text differs by one space is changed, text compared byte for byte", () => {
  assert.deepEqual(replanOf({ "a.yaml": "src/a.ts: any\n" }, { current: { "a.yaml": "src/a.ts:  any\n" }, pending: [] }), {
    dropped: [], added: [], changed: ["a"], shifts: [], recordedReads: true,
  });
});

test("an agent whose scope file text and name are unchanged is neither changed nor shifted, whatever pending holds", () => {
  const files = { "a.yaml": "src/cart.ts:\n  edit: [addItem]\n" };
  assert.deepEqual(replanOf(files, { current: { ...files }, pending: [addItem] }), {
    dropped: [], added: [], changed: [], shifts: [], recordedReads: true,
  });
});

test("dropped and added are each sorted by code-unit order", () => {
  const recorded = { "b.yaml": "docs/b.md: any\n", "a.yaml": "docs/a.md: any\n", "B.yaml": "docs/B.md: any\n", "a-b.yaml": "docs/ab.md: any\n" };
  const current = { "d.yaml": "docs/d.md: any\n", "c.yaml": "docs/c.md: any\n" };
  assert.deepEqual(replanOf(recorded, { current, pending: [] }), {
    dropped: ["B", "a", "a-b", "b"], added: ["c", "d"], changed: [], shifts: [], recordedReads: true,
  });
});

test("an agent recorded under two scope files is dropped once, and the recorded files do not parse", () => {
  const recorded = { "a.yaml": "docs/a.md: any\n", "a.yml": "docs/a.md: any\n" };
  assert.deepEqual(replanOf(recorded, { current: {}, pending: [] }), {
    dropped: ["a"], added: [], changed: [], shifts: [], recordedReads: false,
  });
});

test("a change that an agent's edit list stops naming shows that agent before and then nothing after", () => {
  const recorded = { "a.yaml": "src/cart.ts:\n  edit: [addItem]\n" };
  const current = { "a.yaml": "src/cart.ts:\n  edit: [removeItem]\n" };
  assert.deepEqual(replanOf(recorded, { current, pending: [addItem] }), {
    dropped: [], added: [], changed: ["a"],
    shifts: [{ file: "src/cart.ts", path: "addItem", before: ["a"], after: [] }],
    recordedReads: true,
  });
});

test("a change whose claiming agents are the same on both sides is not listed as a shift", () => {
  const recorded = { "a.yaml": "src/cart.ts:\n  edit: [addItem]\n" };
  const current = { "a.yaml": "src/cart.ts:\n  edit: [addItem, removeItem]\n" };
  assert.deepEqual(replanOf(recorded, { current, pending: [addItem] }), {
    dropped: [], added: [], changed: ["a"], shifts: [], recordedReads: true,
  });
});

test("a new agent that claims a pending change shows as CREEP before and the new agent after", () => {
  const recorded = { "a.yaml": "src/cart.ts:\n  edit: [removeItem]\n" };
  const current = { "a.yaml": "src/cart.ts:\n  edit: [removeItem]\n", "b.yaml": "src/cart.ts:\n  edit: [addItem]\n" };
  assert.deepEqual(replanOf(recorded, { current, pending: [addItem] }), {
    dropped: [], added: ["b"], changed: [],
    shifts: [{ file: "src/cart.ts", path: "addItem", before: [], after: ["b"] }],
    recordedReads: true,
  });
});

test("a container's own scope is left out of its before claim, so only the nested agent claims", () => {
  const recorded = {
    "cart.yaml": "src/cart.ts: any\n",
    "cart.line.yaml": "src/cart.ts:\n  edit: [addItem]\n",
  };
  const current = {
    "cart.yaml": "src/cart.ts: any\n",
    "cart.line.yaml": "src/cart.ts:\n  edit: [removeItem]\n",
  };
  assert.deepEqual(replanOf(recorded, { current, pending: [addItem] }), {
    dropped: [], added: [], changed: ["cart.line"],
    shifts: [{ file: "src/cart.ts", path: "addItem", before: ["cart.line"], after: [] }],
    recordedReads: true,
  });
});

test("a member change and its container change are each their own shift, sorted by path", () => {
  const recorded = { "a.yaml": "src/cart.ts:\n  edit: [Cart]\n" };
  const current = { "a.yaml": "src/cart.ts:\n  edit: [removeItem]\n" };
  const member = change({ file: "src/cart.ts", path: "Cart::add", type: "modified" });
  const container = change({ file: "src/cart.ts", path: "Cart", type: "modified" });
  assert.deepEqual(replanOf(recorded, { current, pending: [member, container] }), {
    dropped: [], added: [], changed: ["a"],
    shifts: [
      { file: "src/cart.ts", path: "Cart", before: ["a"], after: [] },
      { file: "src/cart.ts", path: "Cart::add", before: ["a"], after: [] },
    ],
    recordedReads: true,
  });
});

test("shifts with the same file and path keep the order of pending", () => {
  const recorded = { "a.yaml": "src/cart.ts:\n  add: true\n" };
  const current = { "a.yaml": "src/cart.ts:\n  edit: [addItem]\n" };
  const added = change({ file: "src/cart.ts", path: "addItem", type: "added" });
  const modified = change({ file: "src/cart.ts", path: "addItem", type: "modified" });
  assert.deepEqual(replanOf(recorded, { current, pending: [added, modified] }), {
    dropped: [], added: [], changed: ["a"],
    shifts: [
      { file: "src/cart.ts", path: "addItem", before: ["a"], after: [] },
      { file: "src/cart.ts", path: "addItem", before: [], after: ["a"] },
    ],
    recordedReads: true,
  });
});

test("recorded files that do not parse claim nothing before, and recordedReads is false", () => {
  const recorded = { "a.yaml": "- src/cart.ts\n" };
  const current = { "a.yaml": "src/cart.ts:\n  edit: [addItem]\n" };
  assert.deepEqual(replanOf(recorded, { current, pending: [addItem] }), {
    dropped: [], added: [], changed: ["a"],
    shifts: [{ file: "src/cart.ts", path: "addItem", before: [], after: ["a"] }],
    recordedReads: false,
  });
});

test("current files that do not parse claim nothing after, and recordedReads stays true", () => {
  const recorded = { "a.yaml": "src/cart.ts:\n  edit: [addItem]\n" };
  const current = { "a.yaml": "- src/cart.ts\n" };
  assert.deepEqual(replanOf(recorded, { current, pending: [addItem] }), {
    dropped: [], added: [], changed: ["a"],
    shifts: [{ file: "src/cart.ts", path: "addItem", before: ["a"], after: [] }],
    recordedReads: true,
  });
});

test("an empty recorded set reads as parsed", () => {
  assert.deepEqual(replanOf({}, { current: {}, pending: [] }), {
    dropped: [], added: [], changed: [], shifts: [], recordedReads: true,
  });
});

test("the header line lists dropped and added agents joined by comma, then changed", () => {
  const replan: Replan = { dropped: ["a", "b"], added: ["c"], changed: [], shifts: [], recordedReads: true };
  assert.deepEqual(replanLines(replan, { base, count: 2 }), [
    "scopes replaced on base 1a2b3c4d5e6f (replan 2): dropped a, b; added c; changed none",
    "no pending change changes its claim",
  ]);
});

test("empty lists print as none in the header, and a count of 1 prints as 1", () => {
  const replan: Replan = { dropped: [], added: [], changed: [], shifts: [], recordedReads: true };
  assert.deepEqual(replanLines(replan, { base, count: 1 }), [
    "scopes replaced on base 1a2b3c4d5e6f (replan 1): dropped none; added none; changed none",
    "no pending change changes its claim",
  ]);
});

test("a shift line is two spaces, file::path, the before agents joined by comma, then CREEP for an empty after", () => {
  const replan: Replan = {
    dropped: [], added: [], changed: ["a"],
    shifts: [{ file: "src/cart.ts", path: "addItem", before: ["a", "b"], after: [] }],
    recordedReads: true,
  };
  assert.deepEqual(replanLines(replan, { base, count: 1 }), [
    "scopes replaced on base 1a2b3c4d5e6f (replan 1): dropped none; added none; changed a",
    "  src/cart.ts::addItem: a, b -> CREEP",
  ]);
});

test("an empty before side reads unreadable when recordedReads is false", () => {
  const replan: Replan = {
    dropped: [], added: [], changed: ["a"],
    shifts: [{ file: "src/cart.ts", path: "addItem", before: [], after: ["a"] }],
    recordedReads: false,
  };
  assert.deepEqual(replanLines(replan, { base, count: 1 }), [
    "scopes replaced on base 1a2b3c4d5e6f (replan 1): dropped none; added none; changed a",
    "  src/cart.ts::addItem: unreadable -> a",
  ]);
});

test("shift lines follow the order given, not sorted, and print dotted agent names as they are", () => {
  const replan: Replan = {
    dropped: [], added: [], changed: [],
    shifts: [
      { file: "src/b.ts", path: "x", before: ["cart.line"], after: [] },
      { file: "src/a.ts", path: "y", before: ["a"], after: ["a", "cart.line"] },
    ],
    recordedReads: true,
  };
  assert.deepEqual(replanLines(replan, { base, count: 1 }), [
    "scopes replaced on base 1a2b3c4d5e6f (replan 1): dropped none; added none; changed none",
    "  src/b.ts::x: cart.line -> CREEP",
    "  src/a.ts::y: a -> a, cart.line",
  ]);
});

test("an empty before side reads CREEP when recordedReads is true", () => {
  const replan: Replan = {
    dropped: [], added: ["b"], changed: [],
    shifts: [{ file: "src/cart.ts", path: "addItem", before: [], after: ["b"] }],
    recordedReads: true,
  };
  assert.deepEqual(replanLines(replan, { base, count: 1 }), [
    "scopes replaced on base 1a2b3c4d5e6f (replan 1): dropped none; added b; changed none",
    "  src/cart.ts::addItem: CREEP -> b",
  ]);
});

test("an empty after side reads CREEP even when recordedReads is false", () => {
  const replan: Replan = {
    dropped: [], added: [], changed: [],
    shifts: [{ file: "src/cart.ts", path: "addItem", before: [], after: [] }],
    recordedReads: false,
  };
  assert.deepEqual(replanLines(replan, { base, count: 1 }), [
    "scopes replaced on base 1a2b3c4d5e6f (replan 1): dropped none; added none; changed none",
    "  src/cart.ts::addItem: unreadable -> CREEP",
  ]);
});
