import assert from "node:assert/strict";
import { parseScopes } from "./scopes.ts";
import { test } from "node:test";

for (const text of ["x: {k: &n !!null any, edit: *n}\n", "x: {k: &n !!null any, add: *n}\n"]) {
  test(`a rule field that is an alias to a !!null node ${JSON.stringify(text)} is refused, not read as a rule`, () => {
    const result = parseScopes({ "alpha.yaml": text });
    assert.equal(result.ok, false);
    assert.match(result.ok ? "" : result.message, /"null" is not a glob or a rule/);
  });
}
