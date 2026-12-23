import assert from "node:assert/strict";
import { parseScopes } from "./scopes.ts";
import { parseTierPolicy } from "./split/tiers.ts";
import { test } from "node:test";

const ADD_REFUSAL = /add must be true, false, or name patterns/;

test("a plain yes added through an alias to the rule is refused, as the same rule written inline is", () => {
  const result = parseScopes({ "alpha.yaml": "src/b.ts: {edit: [x], note: &r {add: yes}}\nsrc/a.ts: *r\n" });
  assert.equal(result.ok, false);
  assert.match(result.ok ? "" : result.message, ADD_REFUSAL);
});

test("with a %YAML 1.1 directive, a plain add: yes is refused, not read as add: true", () => {
  const result = parseScopes({ "alpha.yaml": "%YAML 1.1\n---\nsrc/**:\n  add: yes\n" });
  assert.equal(result.ok, false);
  assert.match(result.ok ? "" : result.message, ADD_REFUSAL);
});

test("with a %YAML 1.1 directive, a plain add: y is refused, since 1.1 reads it as a boolean", () => {
  const result = parseScopes({ "alpha.yaml": "%YAML 1.1\n---\nsrc/**:\n  add: y\n" });
  assert.equal(result.ok, false);
  assert.match(result.ok ? "" : result.message, ADD_REFUSAL);
});

test("with a %YAML 1.1 directive, add: true is still accepted", () => {
  const result = parseScopes({ "alpha.yaml": "%YAML 1.1\n---\nsrc/**:\n  add: true\n" });
  assert.equal(result.ok, true);
  assert.equal(result.ok ? result.scopes[0]?.rule.add : undefined, true);
});

test("with a %YAML 1.1 directive, a plain add: yes merged in with <<: *base is refused", () => {
  const text = "%YAML 1.1\n---\nbase: &base {add: yes}\nsrc/**:\n  <<: *base\n  edit: [x]\n";
  const result = parseScopes({ "alpha.yaml": text });
  assert.equal(result.ok, false);
  assert.match(result.ok ? "" : result.message, ADD_REFUSAL);
});

test("a deep nesting with no << merge is reported as nesting too deeply, not as a cyclic merge", () => {
  const text = "x: " + "{a: ".repeat(20000) + "1" + "}".repeat(20000) + "\n";
  const result = parseScopes({ "alpha.yaml": text });
  assert.equal(result.ok, false);
  const message = result.ok ? "" : result.message;
  assert.match(message, /nests too deeply/);
  assert.doesNotMatch(message, /<</);
});

test("a cyclic << merge in a tier policy file is refused with the merge named, not the RangeError text", () => {
  const result = parseTierPolicy("%YAML 1.1\n---\nhigh: &m {note: x, <<: *m}\n", { fileName: "tiers.yaml" });
  assert.equal(result.ok, false);
  const message = result.ok ? "" : result.message;
  assert.match(message, /^tiers\.yaml: .*cyclic or too deeply nested `<<` merge/);
  assert.doesNotMatch(message, /Maximum call stack/);
});
