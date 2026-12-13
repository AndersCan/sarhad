import assert from "node:assert/strict";
import { parseScopes } from "./scopes.ts";
import { test } from "node:test";

test("a scope whose edit value is a number is refused, not read as no rights", () => {
  const parsed = parseScopes({ "alpha.yaml": "src/other/*.ts:\n  edit: 5\n" });
  assert.equal(parsed.ok, false);
  assert.match(parsed.ok ? "" : parsed.message, /scope "src\/other\/\*\.ts" in \.scopes\/alpha\.yaml: edit must be a name or a list of names/);
});

test("a scope whose edit list holds a non-name is refused", () => {
  const parsed = parseScopes({ "alpha.yaml": "src/**:\n  edit: [run, 5]\n" });
  assert.equal(parsed.ok, false);
});

test("a scope with a name or a list of names for edit still parses", () => {
  assert.equal(parseScopes({ "alpha.yaml": "src/a.ts:\n  edit: run\n" }).ok, true);
  assert.equal(parseScopes({ "alpha.yaml": "src/a.ts:\n  edit: [run, other]\n" }).ok, true);
});
