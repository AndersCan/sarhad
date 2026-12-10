import assert from "node:assert/strict";
import { extract } from "./entities.ts";
import { test } from "node:test";

test("sarhad#113: every declarator of a multi-declarator export declare const is exported", async () => {
  const entities = (await extract("a.d.ts", "export declare const a: number, b: string;\n")) ?? [];
  assert.equal(entities.find((entity) => entity.path === "a")?.exported, true);
  assert.equal(entities.find((entity) => entity.path === "b")?.exported, true);
});

test("sarhad#114: export declare const inside declare namespace is an entity under the namespace", async () => {
  const text = "declare namespace N {\n  export declare const x: number;\n}\n";
  const entities = (await extract("a.d.ts", text)) ?? [];
  const x = entities.find((entity) => entity.path === "N::x");
  assert.equal(x?.kind, "variable");
  assert.equal(x?.parent, "N");
});

test("sarhad#105: it.only(\"…\") is a test entity", async () => {
  const entities = (await extract("x.test.ts", 'it.only("solo", () => {});\n')) ?? [];
  assert.ok(entities.some((entity) => entity.path === "test solo" && entity.kind === "test"), JSON.stringify(entities.map((entity) => entity.path)));
});

test("sarhad#105: test.each([...])(\"…\", …) is a test entity", async () => {
  const entities = (await extract("x.test.ts", 'test.each([1])("each %s", () => {});\n')) ?? [];
  assert.ok(entities.some((entity) => entity.path === "test each %s" && entity.kind === "test"), JSON.stringify(entities.map((entity) => entity.path)));
});

test("sarhad#105: it(`…`, …) with a template title is a test entity", async () => {
  const entities = (await extract("x.test.ts", "it(`tmpl`, () => {});\n")) ?? [];
  assert.ok(entities.some((entity) => entity.path === "test tmpl" && entity.kind === "test"), JSON.stringify(entities.map((entity) => entity.path)));
});
