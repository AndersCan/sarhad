import assert from "node:assert/strict";
import { test } from "node:test";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { config } from "../config.ts";
import { declares, dropDeclarationErrors, emitsDeclarations } from "./typescript.ts";

/** TS4058 is raised by declaration emit only; TS2322 is an ordinary type error. */
const TS4058 = { file: "src/use.ts", line: 3, code: "TS4058", msg: "Return type of exported function has or is using name 'Hidden'" };
const TS2322 = { file: "src/use.ts", line: 1, code: "TS2322", msg: "Type 'string' is not assignable to type 'number'." };
/** TS2742 and TS2883 (non-portable inferred type names) and TS9xxx (isolatedDeclarations) come from declaration emit too. */
const TS2742 = { file: "src/use.ts", line: 4, code: "TS2742", msg: "The inferred type of 'make' cannot be named without a reference." };
const TS2883 = { file: "src/use.ts", line: 5, code: "TS2883", msg: "The inferred type of 'make' cannot be named without a reference." };
const TS9010 = { file: "src/use.ts", line: 6, code: "TS9010", msg: "Variable must have an explicit type annotation with --isolatedDeclarations." };

test("declaration-only errors are dropped when the project does not emit declarations", () => {
  assert.deepEqual(dropDeclarationErrors({ diags: [TS4058, TS2322], declares: false }), [TS2322]);
});

test("declaration-emit errors outside TS4xxx are dropped when the project does not emit declarations", () => {
  assert.deepEqual(dropDeclarationErrors({ diags: [TS2742, TS2883, TS9010, TS2322], declares: false }), [TS2322]);
});

test("a config read that cannot start throws instead of keeping every error", () => {
  const saved = config.tscPath;
  config.tscPath = join(tmpdir(), "sarhad-no-such-tsc-binary");
  try {
    assert.throws(() => declares({ dir: tmpdir() }));
  } finally {
    config.tscPath = saved;
  }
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
