import assert from "node:assert/strict";
import { parseScopes } from "./scopes.ts";
import { test } from "node:test";

/**
 * YAML 1.1 reads these plain words as booleans, which is what BREAKING.md's `add: yes` example meant. YAML 1.2 reads
 * them as strings, so a plain word is refused here rather than taken as the exact name.
 */
for (const word of ["yes", "Yes", "YES", "no", "on", "Off", "OFF"]) {
  test(`add: ${word} (a plain scalar) is refused, not read as the name "${word}"`, () => {
    const result = parseScopes({ "alpha.yaml": `src/a.ts: {edit: [x], add: ${word}}\n` });
    assert.equal(result.ok, false);
    assert.match(result.ok ? "" : result.message, /add must be true, false, or name patterns/);
  });
}

test("add: \"yes\" (quoted) is still read as a string pattern, the exact name yes", () => {
  const result = parseScopes({ "alpha.yaml": "src/a.ts: {edit: [x], add: \"yes\"}\n" });
  assert.equal(result.ok, true);
  assert.deepEqual(result.ok ? result.scopes[0]?.rule.addNames : undefined, ["yes"]);
});

test("add: maybe (a plain word that is not a YAML 1.1 boolean) is still the exact name maybe", () => {
  const result = parseScopes({ "alpha.yaml": "src/a.ts: {edit: [x], add: maybe}\n" });
  assert.equal(result.ok, true);
  assert.deepEqual(result.ok ? result.scopes[0]?.rule.addNames : undefined, ["maybe"]);
});

test("add: !!str yes (an explicitly tagged string) is the exact name yes, not refused", () => {
  const result = parseScopes({ "alpha.yaml": "src/a.ts: {edit: [x], add: !!str yes}\n" });
  assert.equal(result.ok, true);
  assert.deepEqual(result.ok ? result.scopes[0]?.rule.addNames : undefined, ["yes"]);
});
