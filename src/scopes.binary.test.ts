import assert from "node:assert/strict";
import { parseScopes } from "./scopes.ts";
import { test } from "node:test";

test("a scope file that holds a !!binary scalar is refused as a scalar, not read per byte", () => {
  assert.deepEqual(parseScopes({ "alpha.yaml": "!!binary aGVsbG8=\n" }), {
    ok: false,
    message: '.scopes/alpha.yaml: "hello" is not a mapping of globs',
  });
});
