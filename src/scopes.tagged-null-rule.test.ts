import assert from "node:assert/strict";
import { parseScopes } from "./scopes.ts";
import { test } from "node:test";

for (const text of ["src/**: !!null {edit: [a]}\n", "!!null src/**: any\n", "src/**: !!null any\n"]) {
  test(`a scope rule whose key or value carries a !!null tag ${JSON.stringify(text)} is refused, not read as a rule`, () => {
    const result = parseScopes({ "alpha.yaml": text });
    assert.equal(result.ok, false);
    assert.match(result.ok ? "" : result.message, /"null" is not a glob or a rule/);
  });
}

test("a scope rule with an untagged null value still reads as a rule with no rights", () => {
  const result = parseScopes({ "alpha.yaml": "src/**:\n" });
  assert.equal(result.ok, true);
  assert.deepEqual(result.ok ? result.scopes.map((scope) => scope.rule) : [], [{ edit: [], add: false, any: false, append: false }]);
});

for (const text of ["x: {k: &n !!null any}\nsrc/**: *n\n", "x: {&n !!null src/**: 1}\n? *n\n: any\n"]) {
  test(`a scope rule whose key or value is an alias to a !!null node ${JSON.stringify(text)} is refused`, () => {
    const result = parseScopes({ "alpha.yaml": text });
    assert.equal(result.ok, false);
    assert.match(result.ok ? "" : result.message, /"null" is not a glob or a rule/);
  });
}

test("a scope rule whose value is an alias to an untagged node still reads as a rule", () => {
  const result = parseScopes({ "alpha.yaml": "x: {k: &n any}\nsrc/**: *n\n" });
  assert.equal(result.ok, true);
  assert.deepEqual(result.ok ? result.scopes.map((scope) => scope.rule.any) : [], [false, true]);
});
