import assert from "node:assert/strict";
import { parseScopes } from "./scopes.ts";
import { test } from "node:test";

test("a scope file that holds a timestamp scalar is refused, not read as no rules", () => {
  assert.deepEqual(parseScopes({ "alpha.yaml": "!!timestamp 2026-12-12\n" }), {
    ok: false,
    message: '.scopes/alpha.yaml: "2026-12-12" is not a mapping of globs',
  });
});
