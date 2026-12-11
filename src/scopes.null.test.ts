import assert from "node:assert/strict";
import { parseScopes } from "./scopes.ts";
import { test } from "node:test";

for (const text of ["null\n", "~\n", "!!null\n", "--- !!null\n", "--- !!null\n...\n", "--- !!null\n# c\n", "!!null ''\n"]) {
  test(`a scope file that holds the bare null ${JSON.stringify(text)} is refused, not read as no rules`, () => {
    assert.deepEqual(parseScopes({ "alpha.yaml": text }), {
      ok: false,
      message: '.scopes/alpha.yaml: "null" is not a mapping of globs',
    });
  });
}

for (const text of ["", "# no rules yet\n", "---\n"]) {
  test(`a scope file with no document content ${JSON.stringify(text)} still reads as no rules`, () => {
    assert.deepEqual(parseScopes({ "alpha.yaml": text }), { ok: true, scopes: [] });
  });
}
