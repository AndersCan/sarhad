import assert from "node:assert/strict";
import { parseScopes } from "./scopes.ts";
import { test } from "node:test";

for (const text of [
  "x: {<<: &m {add: any}, edit: [a]}\n",
  "x: {<<: &m {add: !!null any}, edit: [a]}\n",
  "base: &b {edit: [a]}\n<<: {src/**: any}\n",
]) {
  test(`a YAML merge key in a scope file ${JSON.stringify(text)} is refused, not silently dropped`, () => {
    const result = parseScopes({ "alpha.yaml": text });
    assert.equal(result.ok, false);
    assert.match(result.ok ? "" : result.message, /<</);
  });
}

test("a rule with plain fields and no merge key still reads add: true", () => {
  const result = parseScopes({ "alpha.yaml": "x: {edit: [a], add: true}\n" });
  assert.equal(result.ok, true);
  assert.equal(result.ok ? result.scopes[0]?.rule.add : undefined, true);
});
