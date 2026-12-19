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

for (const text of ["%YAML 1.1\n---\nx: {e: &m {edit: !!null a}, <<: *m}\n", "%YAML 1.1\n---\nx: {e: &m {edit: !!null a}, <<: [*m]}\n"]) {
  test(`a !!null field reached through a %YAML 1.1 merge ${JSON.stringify(text)} is refused, not read as a rule`, () => {
    const result = parseScopes({ "alpha.yaml": text });
    assert.equal(result.ok, false);
    assert.match(result.ok ? "" : result.message, /"null" is not a glob or a rule/);
  });
}

test("a %YAML 1.1 merge of plain fields still reads as a rule", () => {
  const result = parseScopes({ "alpha.yaml": "%YAML 1.1\n---\nx: {e: &m {edit: [a]}, <<: *m}\n" });
  assert.equal(result.ok, true);
  assert.deepEqual(result.ok ? result.scopes[0]?.rule.edit : [], ["a"]);
});

test("a rule with plain fields and no merge key still reads add: true", () => {
  const result = parseScopes({ "alpha.yaml": "x: {edit: [a], add: true}\n" });
  assert.equal(result.ok, true);
  assert.equal(result.ok ? result.scopes[0]?.rule.add : undefined, true);
});

test("a !!null field in a glob merged by a %YAML 1.1 merge key is refused, as it is when written out", () => {
  const result = parseScopes({ "alpha.yaml": "%YAML 1.1\n---\ng: &g {src/**: {edit: !!null a}}\n<<: *g\n" });
  assert.equal(result.ok, false);
  assert.match(result.ok ? "" : result.message, /"null" is not a glob or a rule/);
});

test("a cyclic merge key in a scope file is refused without recursing forever", () => {
  const result = parseScopes({ "alpha.yaml": "x: &m {edit: [a], <<: *m}\n" });
  assert.equal(result.ok, false);
  assert.match(result.ok ? "" : result.message, /<</);
});
