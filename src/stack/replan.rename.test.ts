import assert from "node:assert/strict";
import { test } from "node:test";
import { replanOf } from "./replan.ts";

test("a scope file renamed without a text change is not a changed agent", () => {
  const replan = replanOf({ "a.yaml": "src/a.ts: any\n" }, { current: { "a.yml": "src/a.ts: any\n" }, pending: [] });
  assert.deepEqual(replan.changed, []);
});

test("a scope file whose text changed is still a changed agent", () => {
  const replan = replanOf({ "a.yaml": "src/a.ts: any\n" }, { current: { "a.yaml": "src/**: any\n" }, pending: [] });
  assert.deepEqual(replan.changed, ["a"]);
});
