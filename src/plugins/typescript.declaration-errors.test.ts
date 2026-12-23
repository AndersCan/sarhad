import assert from "node:assert/strict";
import { test } from "node:test";
import { dropDeclarationErrors, emitsDeclarations } from "./typescript.ts";

/** TS4058 is raised by declaration emit only; TS2322 is an ordinary type error. */
const TS4058 = { file: "src/use.ts", line: 3, code: "TS4058", msg: "Return type of exported function has or is using name 'Hidden'" };
const TS2322 = { file: "src/use.ts", line: 1, code: "TS2322", msg: "Type 'string' is not assignable to type 'number'." };

test("declaration-only errors are dropped when the project does not emit declarations", () => {
  assert.deepEqual(dropDeclarationErrors({ diags: [TS4058, TS2322], declares: false }), [TS2322]);
});

test("declaration-only errors are kept when the project emits declarations", () => {
  assert.deepEqual(dropDeclarationErrors({ diags: [TS4058, TS2322], declares: true }), [TS4058, TS2322]);
});

test("a project emits declarations with declaration or composite set to true", () => {
  assert.equal(emitsDeclarations(`{ "compilerOptions": { "declaration": true } }`), true);
  assert.equal(emitsDeclarations(`{ "compilerOptions": { "composite": true } }`), true);
});

test("a project does not emit declarations when neither is set, or both are false", () => {
  assert.equal(emitsDeclarations(`{ "compilerOptions": { "noEmit": true } }`), false);
  assert.equal(emitsDeclarations(`{ "compilerOptions": { "declaration": false } }`), false);
});

test("a config that does not parse keeps its declaration errors", () => {
  assert.equal(emitsDeclarations(`{ "compilerOptions": `), true);
});
