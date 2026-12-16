import assert from "node:assert/strict";
import { parseScopes } from "./scopes.ts";
import { scopeFindings } from "./overlap.ts";
import { test } from "node:test";

interface FindingsOptions {
  tracked: string[];
}

function findings(files: Record<string, string>, options: FindingsOptions) {
  const parsed = parseScopes(files);
  if (!parsed.ok) assert.fail(parsed.message);
  return scopeFindings({ scopes: parsed.scopes, files: options.tracked });
}

test("two scopes each editing the same planned new file is an ERROR", () => {
  const got = findings(
    { "alpha.yaml": "src/new.ts: {edit: [run]}\n", "beta.yaml": "src/new.ts: {edit: [run]}\n" },
    { tracked: ["src/a.ts", "src/b.ts"] },
  );
  assert.deepEqual(got, [{ level: "ERROR", file: "src/new.ts", agents: ["alpha", "beta"], message: "alpha and beta both edit run" }]);
});

test("two scopes on one planned file with different names: clean, no WARN", () => {
  const got = findings(
    { "alpha.yaml": "src/new.ts: {edit: [run]}\n", "beta.yaml": "src/new.ts: {edit: [stop]}\n" },
    { tracked: ["src/a.ts", "src/b.ts"] },
  );
  assert.deepEqual(got, []);
});

test("an any scope on a planned file overlapping another scope is an ERROR", () => {
  const got = findings(
    { "alpha.yaml": "src/new.ts: any\n", "beta.yaml": "src/new.ts: {edit: [run]}\n" },
    { tracked: ["src/a.ts"] },
  );
  assert.deepEqual(got, [{ level: "ERROR", file: "src/new.ts", agents: ["alpha", "beta"], message: "alpha's any scope overlaps beta's" }]);
});

test("one scope alone on a planned file: no findings", () => {
  const got = findings({ "alpha.yaml": "src/new.ts: {edit: [run]}\n" }, { tracked: ["src/a.ts"] });
  assert.deepEqual(got, []);
});

test("two scopes on a glob matching nothing and not a planned path: WARN each, no ERROR", () => {
  const got = findings(
    { "alpha.yaml": "src/*.tsx: {edit: [run]}\n", "beta.yaml": "src/*.tsx: {edit: [run]}\n" },
    { tracked: ["src/a.ts"] },
  );
  assert.deepEqual(got.map((f) => f.level), ["WARN", "WARN"]);
});

test("two scopes editing one tracked exact path: exactly one ERROR", () => {
  const got = findings(
    { "alpha.yaml": "src/a.ts: {edit: [run]}\n", "beta.yaml": "src/a.ts: {edit: [run]}\n" },
    { tracked: ["src/a.ts", "src/b.ts"] },
  );
  assert.deepEqual(got, [{ level: "ERROR", file: "src/a.ts", agents: ["alpha", "beta"], message: "alpha and beta both edit run" }]);
});

test("an agent and its nested agent never overlap, even both any", () => {
  const got = findings(
    { "a.yaml": "src/**: any\n", "a.b.yaml": "src/a.ts: any\n" },
    { tracked: ["src/a.ts"] },
  );
  assert.deepEqual(got, []);
});

test("an any scope of a and a sibling ab on one file is an ERROR", () => {
  const got = findings(
    { "a.yaml": "src/**: any\n", "ab.yaml": "src/a.ts: any\n" },
    { tracked: ["src/a.ts"] },
  );
  assert.deepEqual(got, [{ level: "ERROR", file: "src/a.ts", agents: ["a", "ab"], message: "a's any scope overlaps ab's" }]);
});

test("add patterns: two agents with different add patterns on one file are clean; an equal pattern is a WARN", () => {
  const tracked = ["src/cart.ts"];
  const clean = findings({ "a.yaml": "src/cart.ts: {add: true}\n", "b.yaml": "src/cart.ts: {add: [\"total*\"]}\n", "c.yaml": "src/cart.ts: {add: [\"totalTax*\"]}\n" }, { tracked });
  assert.deepEqual(clean, []);
  const same = findings({ "a.yaml": "src/cart.ts: {add: [\"sum*\", \"total*\"]}\n", "b.yaml": "src/cart.ts: {add: [\"total*\"]}\n" }, { tracked });
  assert.deepEqual(same, [{ level: "WARN", file: "src/cart.ts", agents: ["a", "b"], message: "a and b may both add here; new names may collide" }]);
});
