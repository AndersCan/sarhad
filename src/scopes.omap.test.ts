import assert from "node:assert/strict";
import { parseScopes } from "./scopes.ts";
import { test } from "node:test";

test("a scope value written as a !!omap list is refused like a plain list", () => {
  assert.deepEqual(parseScopes({ "alpha.yaml": "src/**: !!omap\n  - edit: [y]\n" }), {
    ok: false,
    message: 'scope "src/**" in .scopes/alpha.yaml: a list is not any, append or a mapping with edit and add',
  });
});

test("a top-level !!omap list is refused like a plain top-level list", () => {
  assert.deepEqual(parseScopes({ "alpha.yaml": "!!omap\n  - src/**: any\n" }), {
    ok: false,
    message: ".scopes/alpha.yaml: a list is not a mapping of globs",
  });
});
