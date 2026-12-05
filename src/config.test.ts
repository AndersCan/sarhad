import assert from "node:assert/strict";
import { test } from "node:test";
import { timeoutMs } from "./config.ts";

test("timeoutMs accepts only a positive whole number of ms", () => {
  assert.equal(timeoutMs("500"), 500);
  assert.equal(timeoutMs(" 250 "), 250);
  assert.equal(timeoutMs(undefined), 600_000);
  for (const bad of ["0", "", "  ", "-5", "1.5", "abc", "NaN", "Infinity"]) {
    assert.equal(timeoutMs(bad), 600_000, `"${bad}" falls back to the default`);
  }
});
