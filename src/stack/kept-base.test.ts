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
const OTHER = "src/other.ts";

// a is a container, so a.x is the only leaf of the recorded scopes; src/money.ts is CREEP against them.
const RECORDED = {
  "a.yaml": "src/**: any\n",
  "a.x.yaml": "src/other.ts: {edit: [name]}\n",
};
const CURRENT = { ...RECORDED, "a.y.yaml": "src/money.ts: any\n" };

// creepClaims

test("creepClaims -> a pending change the recorded scopes leave CREEP, claimed by a current scope, refuses that agent", () => {
  const pending = [change(MONEY, { path: "zero", type: "modified" })];
  assert.deepEqual(creepClaims(pending, { recorded: RECORDED, current: CURRENT }), [
    { agent: "a.y", why: "claims src/money.ts::zero, which the recorded scopes leave CREEP" },
  ]);
});

test("creepClaims -> a pending change already claimed by the recorded scopes is not refused", () => {
  const pending = [change(OTHER, { path: "name", type: "modified" })];
  assert.deepEqual(creepClaims(pending, { recorded: RECORDED, current: CURRENT }), []);
});

// unreportedOf

test("unreportedOf -> CREEP changes are counted and claimed changes are not", () => {
  const pending = [change(MONEY, { path: "zero", type: "modified" }), change(OTHER, { path: "name", type: "modified" })];
  assert.deepEqual(unreportedOf(pending, { recorded: RECORDED }), { changes: 2, creep: 1 });
});

test("unreportedOf -> a CREEP member row is left out when its top row in the same file is CREEP too", () => {
  const pending = [
    change(MONEY, { path: "Box", type: "modified" }),
    change(MONEY, { path: "Box::size", type: "modified" }),
    change(MONEY, { path: "Other", type: "cosmetic" }),
  ];
  assert.deepEqual(unreportedOf(pending, { recorded: RECORDED }), { changes: 2, creep: 1 });
});
