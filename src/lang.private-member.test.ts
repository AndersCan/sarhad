import assert from "node:assert/strict";
import { type Entity, extract } from "./entities.ts";
import { test } from "node:test";

interface EntityLookup {
  text: string;
  path: string;
}

async function entityAt(options: EntityLookup): Promise<Entity | undefined> {
  const entities = (await extract("box.ts", options.text)) ?? [];
  return entities.find((entity) => entity.path === options.path);
}

function headerOf(entity: Entity | undefined): string | undefined {
  return entity?.header;
}

test("a private field (#id) of an exported class is not exported", async () => {
  const text = "export class Box {\n  #id: number | undefined\n  get(): number { return 1 }\n}\n";
  assert.equal((await entityAt({ text, path: "Box" }))?.exported, true);
  assert.equal((await entityAt({ text, path: "Box::#id" }))?.exported, false);
  assert.equal((await entityAt({ text, path: "Box::get" }))?.exported, true);
});

test("a method with the private modifier is not exported, a public one is", async () => {
  const text = "export class Box {\n  private secret(): number { return 1 }\n  public open(): number { return 2 }\n  value: number = 3\n}\n";
  assert.equal((await entityAt({ text, path: "Box::secret" }))?.exported, false);
  assert.equal((await entityAt({ text, path: "Box::open" }))?.exported, true);
  assert.equal((await entityAt({ text, path: "Box::value" }))?.exported, true);
});

test("a type change of a public field stays exported, so it remains a signature change", async () => {
  const before = "export class Box {\n  value: number | undefined\n}\n";
  const after = "export class Box {\n  value: string | undefined\n}\n";
  const was = await entityAt({ text: before, path: "Box::value" });
  const now = await entityAt({ text: after, path: "Box::value" });
  assert.notEqual(headerOf(was), headerOf(now));
  assert.equal(now?.exported, true);
});
