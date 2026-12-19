import assert from "node:assert/strict";
import { test } from "node:test";
import { parseScopes } from "./scopes.ts";

test("a cyclic %YAML 1.1 merge key is refused with a message naming the file and the cause, not a stack overflow", () => {
  const result = parseScopes({ "alpha.yaml": "%YAML 1.1\n---\nx: &m {edit: [a], <<: *m}\n" });
  assert.equal(result.ok, false);
  assert.match(result.ok ? "" : result.message, /^\.scopes\/alpha\.yaml: .*cyclic or too deeply nested `<<` merge/);
  assert.doesNotMatch(result.ok ? "" : result.message, /Maximum call stack/);
});
