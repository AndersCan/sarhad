import assert from "node:assert/strict";
import { parseScopes } from "./scopes.ts";
import { test } from "node:test";

for (const text of ["&a\n", "--- &a\n", "&a ~\n"]) {
  test(`a scope file holding only the anchored null ${JSON.stringify(text)} is refused, not read as no rules`, () => {
    assert.deepEqual(parseScopes({ "alpha.yaml": text }), {
      ok: false,
      message: '.scopes/alpha.yaml: "null" is not a mapping of globs',
    });
  });
}
