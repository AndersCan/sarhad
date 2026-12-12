import assert from "node:assert/strict";
import { parseScopes } from "./scopes.ts";
import { test } from "node:test";

for (const text of ["- src/**: any\n", "- src/**\n", "[]\n", "- src/**: any\n- lib/**: append\n"]) {
  test(`a scope file whose top level is a list ${JSON.stringify(text)} is refused, not read as no rights`, () => {
    assert.deepEqual(parseScopes({ "alpha.yaml": text }), {
      ok: false,
      message: ".scopes/alpha.yaml: a list is not a mapping of globs",
    });
  });
}
