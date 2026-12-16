import { strict as assert } from "node:assert";
import { test } from "node:test";
import { HELP } from "./args.ts";

test("the exit status section names a scope ERROR on a file the base does not hold", () => {
  const collapsed = HELP.replace(/\s+/g, " ");
  assert.match(collapsed, /scope ERROR on a file the base does not hold/);
});
