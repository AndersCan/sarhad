import assert from "node:assert/strict";
import { diffChanges } from "./diff.ts";
import { test } from "node:test";

// A one-line arrow const whose only edit is inside its body: the header (the signature) is unchanged.
const SUM_BEFORE = "const add = (a: number, b: number) => a + b;\nexport const sum = (a: number, b: number) => add(a, b);\n";
const SUM_BODY_AFTER = "const add = (a: number, b: number) => a + b;\nexport const sum = (a: number, b: number) => add(b, a);\n";

interface ChangeNamedOptions { name: string }

function changeNamed(changes: Awaited<ReturnType<typeof diffChanges>>, options: ChangeNamedOptions) {
  const found = changes.find((change) => change.name === options.name);
  const names = changes.map((change) => change.name);
  const listed = names.join(", ");
  assert.ok(found, `no change named ${options.name}; got ${listed}`);
  return found;
}

test("an arrow const edited only inside its body is initializerBodyOnly, with headerChanged still true", async () => {
  const changes = await diffChanges([{ file: "src/m.ts", before: SUM_BEFORE, after: SUM_BODY_AFTER }]);
  const sum = changeNamed(changes, { name: "sum" });
  assert.equal(sum.type, "modified");
  assert.equal(sum.headerChanged, true);
  assert.equal(sum.initializerBodyOnly, true);
});

test("an arrow const whose parameter list changed is not initializerBodyOnly", async () => {
  const after = "const add = (a: number, b: number) => a + b;\nexport const sum = (a: number, b: number, c = 1) => add(a, b);\n";
  const changes = await diffChanges([{ file: "src/m.ts", before: SUM_BEFORE, after }]);
  assert.ok(!changeNamed(changes, { name: "sum" }).initializerBodyOnly);
});

test("a function expression edited only inside its body is initializerBodyOnly", async () => {
  const before = "export const f = function (a: number) { return a; };\n";
  const after = "export const f = function (a: number) { return a + 1; };\n";
  const changes = await diffChanges([{ file: "src/m.ts", before, after }]);
  assert.equal(changeNamed(changes, { name: "f" }).initializerBodyOnly, true);
});

test("a const with a literal initializer changed is not initializerBodyOnly", async () => {
  const changes = await diffChanges([{ file: "src/m.ts", before: "export const x = 1;\n", after: "export const x = 2;\n" }]);
  assert.ok(!changeNamed(changes, { name: "x" }).initializerBodyOnly);
});
