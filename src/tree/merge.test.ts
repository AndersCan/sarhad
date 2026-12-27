import assert from "node:assert/strict";
import { test } from "node:test";
import type { ScopeRule } from "../implement/scope.ts";
import { mergeScopes } from "./merge.ts";

test("mergeScopes of no scopes is an empty scope", () => {
  assert.deepEqual(mergeScopes([]), {});
});

test("mergeScopes keeps files in the order first seen, and a file in one scope keeps its rule", () => {
  assert.deepEqual(
    mergeScopes([{ "b.ts": "any", "a.ts": { edit: ["x"] } }, { "c.ts": "append" }]),
    { "b.ts": "any", "a.ts": { edit: ["x"] }, "c.ts": "append" },
  );
});

test("mergeScopes lets any win over any other rule on the same file", () => {
  assert.deepEqual(mergeScopes([{ "a.ts": { edit: ["x"], add: true } }, { "a.ts": "any" }]), { "a.ts": "any" });
  assert.deepEqual(mergeScopes([{ "a.ts": "any" }, { "a.ts": "append" }]), { "a.ts": "any" });
});

test("mergeScopes joins append with append, and append with an edit rule as that rule with add true", () => {
  assert.deepEqual(mergeScopes([{ "a.ts": "append" }, { "a.ts": "append" }]), { "a.ts": "append" });
  assert.deepEqual(mergeScopes([{ "a.ts": "append" }, { "a.ts": { edit: ["x"], add: ["y*"] } }]), { "a.ts": { edit: ["x"], add: true } });
});

test("mergeScopes unions two edit rules, each name once, in the order first seen", () => {
  assert.deepEqual(mergeScopes([{ "a.ts": { edit: ["x", "y"] } }, { "a.ts": { edit: ["y", "z"] } }]), { "a.ts": { edit: ["x", "y", "z"] } });
});

test("mergeScopes gives add true when either edit rule has true", () => {
  assert.deepEqual(
    mergeScopes([{ "a.ts": { edit: ["x"], add: true } }, { "a.ts": { edit: ["y"], add: ["q*"] } }]),
    { "a.ts": { edit: ["x", "y"], add: true } },
  );
});

test("mergeScopes unions the add patterns of both rules, each once, and leaves add out when neither has one", () => {
  assert.deepEqual(
    mergeScopes([{ "a.ts": { edit: ["x"], add: ["t*", "u*"] } }, { "a.ts": { edit: ["y"], add: ["u*", "v*"] } }]),
    { "a.ts": { edit: ["x", "y"], add: ["t*", "u*", "v*"] } },
  );
  assert.deepEqual(mergeScopes([{ "a.ts": { edit: ["x"] } }, { "a.ts": { edit: ["y"] } }]), { "a.ts": { edit: ["x", "y"] } });
});

test("mergeScopes never changes its input", () => {
  const first: Record<string, ScopeRule> = { "a.ts": { edit: ["x"], add: ["t*"] } };
  const second: Record<string, ScopeRule> = { "a.ts": { edit: ["y"], add: ["u*"] } };
  const before = structuredClone([first, second]);
  const merged = mergeScopes([first, second]);
  assert.deepEqual([first, second], before);
  assert.deepEqual(merged, { "a.ts": { edit: ["x", "y"], add: ["t*", "u*"] } });
  assert.notEqual(mergeScopes([first])["a.ts"], first["a.ts"]);
});
