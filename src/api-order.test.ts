import assert from "node:assert/strict";
import { sameApi } from "./api-order.ts";
import { test } from "node:test";

test("swapped class methods are the same API", () => {
  assert.equal(sameApi("class Box { first(): number; second(): number; }", { after: "class Box { second(): number; first(): number; }" }), true);
});

test("swapped interface members are the same API", () => {
  assert.equal(sameApi("interface I { a: string; b(): void; }", { after: "interface I { b(): void; a: string; }" }), true);
});

test("swapped overloads are a change", () => {
  assert.equal(sameApi("class C { f(a: string): void; f(a: number): void; }", { after: "class C { f(a: number): void; f(a: string): void; }" }), false);
});

test("a changed return type is a change", () => {
  assert.equal(sameApi("class Box { first(): number; second(): number; }", { after: "class Box { first(): string; second(): number; }" }), false);
});

test("an enum is compared as a plain string", () => {
  assert.equal(sameApi("enum E { A = 0, B = 1 }", { after: "enum E { B = 1, A = 0 }" }), false);
});

test("a member with an arrow type swapped with another is the same API", () => {
  assert.equal(sameApi("interface I { cb: (x: number) => void; n: number; }", { after: "interface I { n: number; cb: (x: number) => void; }" }), true);
});

test("undefined against a string is a change", () => {
  assert.equal(sameApi(undefined, { after: "class Box { first(): number; }" }), false);
});
