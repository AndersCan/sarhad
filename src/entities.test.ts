import assert from "node:assert/strict";
import { extract } from "./entities.ts";
import { test } from "node:test";

test(".d.ts: exported declare const and let are exported variables, a bare declare const is not exported", async () => {
  const text = "export declare const value: number;\nexport declare let count: string;\ndeclare const hidden: number;\n";
  const entities = (await extract("a.d.ts", text)) ?? [];
  const exported: string[][] = [];
  for (const entity of entities) if (entity.exported) exported.push([entity.path, entity.kind, entity.text]);
  assert.deepEqual(exported, [
    ["value", "variable", "export declare const value: number;"],
    ["count", "variable", "export declare let count: string;"],
  ]);
  assert.equal(entities.find((entity) => entity.path === "hidden")?.exported, false);
});
