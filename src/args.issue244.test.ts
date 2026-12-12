import { test } from "node:test";
import assert from "node:assert/strict";
import { HELP } from "./args.ts";

test("help says scope files come from the repository root .scopes/", () => {
  assert.ok(HELP.includes("Scopes are read from the root .scopes/*.yaml"), HELP);
  assert.ok(!HELP.includes("<repo>/.scopes"), HELP);
});
