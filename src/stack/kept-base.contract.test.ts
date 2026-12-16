import { test } from "node:test";
import assert from "node:assert/strict";
import type { Change, ChangeType } from "../diff.ts";
import { creepClaims, unreportedOf } from "./kept-base.ts";

interface ChangeOptions {
  path: string;
  type: ChangeType;
  extra?: Partial<Change>;
}

// A change row as diff.ts emits it: a member row's path is "<top>::<member>" and its top is the container.
function change(file: string, options: ChangeOptions): Change {
  const top = options.path.split("::")[0];
  return {
    file, path: options.path, name: options.path.split("::").pop() ?? options.path, top, kind: "function", type: options.type,
    exported: true, headerChanged: options.type !== "modified", line: 1, fileCreated: false,
    newSuppressions: [], linesAdded: 1, linesRemoved: 0, ...options.extra,
  };
}

const MONEY = "src/money.ts";

// unreportedOf

test("changes -> the number of changes whose type is not cosmetic counts added, modified, deleted, renamed and moved", () => {
  const changes = [
    change(MONEY, { path: "add", type: "added" }),
    change(MONEY, { path: "sub", type: "modified" }),
    change(MONEY, { path: "mul", type: "deleted" }),
    change(MONEY, { path: "div", type: "renamed", extra: { oldPath: "divide" } }),
    change("src/new.ts", { path: "f", type: "moved", extra: { oldFile: "src/old.ts", oldPath: "f" } }),
  ];
  assert.deepEqual(unreportedOf(changes, { recorded: {} }), { changes: 5, creep: 5 });
});

test("changes -> cosmetic changes are never counted", () => {
  const changes = [change(MONEY, { path: "add", type: "cosmetic" }), change(MONEY, { path: "sub", type: "added" })];
  assert.deepEqual(unreportedOf(changes, { recorded: {} }), { changes: 1, creep: 1 });
});

test("changes -> no changes gives changes 0 and creep 0", () => {
  assert.deepEqual(unreportedOf([], { recorded: {} }), { changes: 0, creep: 0 });
});

test("changes -> only cosmetic changes give changes 0 and creep 0", () => {
  const changes = [change(MONEY, { path: "add", type: "cosmetic" }), change(MONEY, { path: "sub", type: "cosmetic" })];
  assert.deepEqual(unreportedOf(changes, { recorded: {} }), { changes: 0, creep: 0 });
});

test("creep -> a structural change that no leaf scope of recorded claims is counted", () => {
  const recorded = { "a.yaml": "src/money.ts: {edit: [add]}\n" };
  const changes = [change(MONEY, { path: "add", type: "modified" }), change(MONEY, { path: "sub", type: "modified" })];
  assert.deepEqual(unreportedOf(changes, { recorded }), { changes: 2, creep: 1 });
});

test("creep -> a structural change that a leaf scope of recorded claims is not counted", () => {
  const recorded = { "a.yaml": "src/money.ts: {edit: [add]}\n" };
  assert.deepEqual(unreportedOf([change(MONEY, { path: "add", type: "modified" })], { recorded }), { changes: 1, creep: 0 });
});

test("creep -> only leaf scopes claim: a container scope that would claim the change does not", () => {
  const recorded = {
    "a.yaml": "src/**: {edit: [add]}\n",
    "a.b.yaml": "src/money.ts: {edit: [zero]}\n",
  };
  assert.deepEqual(unreportedOf([change(MONEY, { path: "add", type: "modified" })], { recorded }), { changes: 1, creep: 1 });
});

test("creep -> a change claimed by a nested leaf agent is not counted", () => {
  const recorded = {
    "a.yaml": "src/**: {edit: [add]}\n",
    "a.b.yaml": "src/money.ts: {edit: [zero]}\n",
  };
  assert.deepEqual(unreportedOf([change(MONEY, { path: "zero", type: "modified" })], { recorded }), { changes: 1, creep: 0 });
});

test("creep -> recorded {} makes every structural change CREEP", () => {
  const changes = [change(MONEY, { path: "add", type: "added" }), change(MONEY, { path: "sub", type: "modified" })];
  assert.deepEqual(unreportedOf(changes, { recorded: {} }), { changes: 2, creep: 2 });
});

test("creep -> a CREEP member row whose top-level row in the same file is CREEP is not counted", () => {
  const changes = [change(MONEY, { path: "Money", type: "added" }), change(MONEY, { path: "Money::add", type: "added" })];
  assert.deepEqual(unreportedOf(changes, { recorded: {} }), { changes: 2, creep: 1 });
});

test("creep -> a CREEP member row whose top-level row is absent from the changes is counted", () => {
  const changes = [change(MONEY, { path: "Money::add", type: "modified" })];
  assert.deepEqual(unreportedOf(changes, { recorded: {} }), { changes: 1, creep: 1 });
});

test("creep -> a CREEP member row whose top-level row is CREEP in another file is counted", () => {
  const changes = [change("src/other.ts", { path: "Money", type: "added" }), change(MONEY, { path: "Money::add", type: "added" })];
  assert.deepEqual(unreportedOf(changes, { recorded: {} }), { changes: 2, creep: 2 });
});

test("creep -> a CREEP member row whose top-level row is cosmetic is counted", () => {
  const changes = [change(MONEY, { path: "Money", type: "cosmetic" }), change(MONEY, { path: "Money::add", type: "added" })];
  assert.deepEqual(unreportedOf(changes, { recorded: {} }), { changes: 1, creep: 1 });
});

test("creep -> when a recorded scope file does not parse, creep is undefined and changes is still counted", () => {
  const recorded = { "a.yaml": "src/a**: any\n" };
  const changes = [change(MONEY, { path: "add", type: "modified" }), change(MONEY, { path: "zero", type: "added" })];
  assert.deepEqual(unreportedOf(changes, { recorded }), { changes: 2, creep: undefined });
});

test("creep -> 0 when no structural change is CREEP", () => {
  const recorded = { "a.yaml": "src/money.ts: {edit: [add, zero]}\n" };
  const changes = [change(MONEY, { path: "add", type: "modified" }), change(MONEY, { path: "zero", type: "modified" })];
  assert.deepEqual(unreportedOf(changes, { recorded }), { changes: 2, creep: 0 });
});

// creepClaims

test("creepClaims -> a new child agent whose scope claims a CREEP zero is refused, its parent a.yaml being a container", () => {
  const recorded = { "a.yaml": "src/**: {edit: [add]}\n" };
  const current = { "a.yaml": "src/**: {edit: [add]}\n", "a.b.yaml": "src/money.ts: any\n" };
  const pending = [change(MONEY, { path: "zero", type: "added" })];
  assert.deepEqual(creepClaims(pending, { recorded, current }), [
    { agent: "a.b", why: "claims src/money.ts::zero, which the recorded scopes leave CREEP" },
  ]);
});

test("creepClaims -> a change that a recorded leaf scope claims is not refused", () => {
  const recorded = { "a.yaml": "src/money.ts: {edit: [zero]}\n" };
  const current = { "a.yaml": "src/money.ts: {edit: [zero]}\n", "b.yaml": "src/**: any\n" };
  assert.deepEqual(creepClaims([change(MONEY, { path: "zero", type: "modified" })], { recorded, current }), []);
});

test("creepClaims -> a change that no current leaf scope claims is not refused", () => {
  const current = { "a.yaml": "lib/**: any\n" };
  assert.deepEqual(creepClaims([change(MONEY, { path: "zero", type: "added" })], { recorded: {}, current }), []);
});

test("creepClaims -> a cosmetic change is never refused", () => {
  const current = { "a.yaml": "src/**: any\n" };
  assert.deepEqual(creepClaims([change(MONEY, { path: "zero", type: "cosmetic" })], { recorded: {}, current }), []);
});

test("creepClaims -> a container agent in current is not refused, only its leaf child is", () => {
  const current = { "a.yaml": "src/**: any\n", "a.b.yaml": "src/money.ts: any\n" };
  assert.deepEqual(creepClaims([change(MONEY, { path: "zero", type: "added" })], { recorded: {}, current }), [
    { agent: "a.b", why: "claims src/money.ts::zero, which the recorded scopes leave CREEP" },
  ]);
});

test("creepClaims -> refusals are sorted by agent, one per agent, naming its first change by file then path", () => {
  const current = { "x.yaml": "src/**: any\n", "a.yaml": "src/**: any\n" };
  const pending = [change(MONEY, { path: "zero", type: "added" }), change("src/alpha.ts", { path: "add", type: "added" })];
  assert.deepEqual(creepClaims(pending, { recorded: {}, current }), [
    { agent: "a", why: "claims src/alpha.ts::add, which the recorded scopes leave CREEP" },
    { agent: "x", why: "claims src/alpha.ts::add, which the recorded scopes leave CREEP" },
  ]);
});

test("creepClaims -> a member row is not skipped: it is refused as its own change", () => {
  const current = { "a.yaml": "src/**: any\n" };
  assert.deepEqual(creepClaims([change(MONEY, { path: "Money::add", type: "added" })], { recorded: {}, current }), [
    { agent: "a", why: "claims src/money.ts::Money::add, which the recorded scopes leave CREEP" },
  ]);
});

test("creepClaims -> an unparseable recorded scope file gives no refusals", () => {
  const recorded = { "a.yaml": "src/a**: any\n" };
  const current = { "a.yaml": "src/**: any\n" };
  assert.deepEqual(creepClaims([change(MONEY, { path: "zero", type: "added" })], { recorded, current }), []);
});

test("creepClaims -> an unparseable current scope file gives no refusals", () => {
  const current = { "a.yaml": "src/a**: any\n" };
  assert.deepEqual(creepClaims([change(MONEY, { path: "zero", type: "added" })], { recorded: {}, current }), []);
});

test("creepClaims -> no pending changes give no refusals", () => {
  const current = { "a.yaml": "src/**: any\n" };
  assert.deepEqual(creepClaims([], { recorded: {}, current }), []);
});
