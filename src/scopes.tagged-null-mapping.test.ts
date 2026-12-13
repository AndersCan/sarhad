import assert from "node:assert/strict";
import { parseScopes } from "./scopes.ts";
import { test } from "node:test";

for (const text of ["--- !!null {}\n", "!!null {}\n", "!!null []\n"]) {
  test(`a scope file tagged null with a mapping body ${JSON.stringify(text)} is refused, not read as no rules`, () => {
    assert.deepEqual(parseScopes({ "alpha.yaml": text }), {
      ok: false,
      message: '.scopes/alpha.yaml: "null" is not a mapping of globs',
    });
  });
}
