import assert from "node:assert/strict";
import { test } from "node:test";
import { agentsOf, containersOf, isAncestorAgent, nameFindings, parentOf } from "./names.ts";

function chain(depth: number): string[] {
  const letters = "abcdefghijklmnop".split("");
  const names: string[] = [];
  for (let index = 1; index <= depth; index++) {
    const prefix = letters.slice(0, index);
    names.push(prefix.join("."));
  }
  return names;
}

test("agentsOf strips .yaml and .yml from each scope file name", () => {
  assert.deepEqual(agentsOf({ "a.yaml": "", "a.b.yml": "src/**: any\n" }), ["a", "a.b"]);
});

test("parentOf drops the last dotted part; a top-level name has none", () => {
  assert.equal(parentOf("a.b.c"), "a.b");
  assert.equal(parentOf("a"), undefined);
});

test("isAncestorAgent is a dotted prefix: a holds a.b, never ab", () => {
  assert.equal(isAncestorAgent("a", { of: "a.b.c" }), true);
  assert.equal(isAncestorAgent("a", { of: "ab.c" }), false);
  assert.equal(isAncestorAgent("a.b", { of: "a.b" }), false);
});

test("containersOf returns the agents that hold another listed agent", () => {
  assert.deepEqual(containersOf(["a", "a.b", "a.b.c", "z"]), new Set(["a", "a.b"]));
});

test("containersOf is empty for flat names", () => {
  assert.deepEqual(containersOf(["alpha", "beta"]), new Set());
});

test("nameFindings is clean when every parent has a scope file", () => {
  assert.deepEqual(nameFindings(["a", "a.b"]), []);
});

test("nameFindings reports a missing direct parent, with both agents", () => {
  assert.deepEqual(nameFindings(["a.b"]), [
    { level: "ERROR", agents: ["a.b", "a"], message: "a.b's parent a has no scope file" },
  ]);
});

test("nameFindings reports eleven levels and nothing for ten", () => {
  assert.deepEqual(nameFindings(chain(10)), []);
  assert.deepEqual(nameFindings(chain(11)), [
    { level: "ERROR", agents: ["a.b.c.d.e.f.g.h.i.j.k"], message: "a.b.c.d.e.f.g.h.i.j.k nests 11 levels; at most 10" },
  ]);
});

test("nameFindings reports an empty name part and nothing else for that agent", () => {
  assert.deepEqual(nameFindings(["a..b", "a"]), [
    { level: "ERROR", agents: ["a..b"], message: "a..b has an empty name part" },
  ]);
});

test("parentOf of a name starting with a dot is the empty string, not undefined", () => {
  assert.equal(parentOf(".a"), "");
});
