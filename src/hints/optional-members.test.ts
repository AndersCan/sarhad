import { test } from "node:test";
import assert from "node:assert/strict";
import { onlyOptionalAdded } from "./optional-members.ts";

test("an added optional property is only an optional addition", async () => {
  assert.equal(await onlyOptionalAdded("interface Options { a: string; }", { after: "interface Options { a: string; b?: number; }" }), true);
});

test("an added optional method is only an optional addition", async () => {
  assert.equal(await onlyOptionalAdded("interface Options { a: string; }", { after: "interface Options { a: string; m?(x: string): void; }" }), true);
});

test("two added optional members are only an optional addition", async () => {
  assert.equal(await onlyOptionalAdded("interface Options { a: string; }", { after: "interface Options { a: string; b?: number; c?: boolean; }" }), true);
});

test("an added readonly optional property is only an optional addition", async () => {
  assert.equal(await onlyOptionalAdded("interface Options { a: string; }", { after: "interface Options { a: string; readonly c?: string; }" }), true);
});

test("an optional member added to an object type alias is only an optional addition", async () => {
  assert.equal(await onlyOptionalAdded("type O = { a: string; };", { after: "type O = { a: string; b?: number; };" }), true);
});

test("an optional member added to a generic interface with extends is only an optional addition", async () => {
  assert.equal(await onlyOptionalAdded("interface O<T> extends B { a: T; }", { after: "interface O<T> extends B { a: T; b?: T; }" }), true);
});

test("an optional member inserted in the middle is only an optional addition", async () => {
  assert.equal(await onlyOptionalAdded("interface I { a: string; c: number; }", { after: "interface I { a: string; b?: number; c: number; }" }), true);
});

test("export on both sides does not change the answer", async () => {
  assert.equal(await onlyOptionalAdded("export interface Options { a: string; }", { after: "export interface Options { a: string; b?: number; }" }), true);
});

test("a string literal that looks like an optional member does not confuse it", async () => {
  assert.equal(await onlyOptionalAdded('interface S { a: "b?: x"; }', { after: 'interface S { a: "b?: x"; c?: number; }' }), true);
});

test("an added required member is not an optional addition", async () => {
  assert.equal(await onlyOptionalAdded("interface Options { a: string; }", { after: "interface Options { a: string; b: number; }" }), false);
});

test("a changed member type is not an optional addition", async () => {
  assert.equal(await onlyOptionalAdded("interface Options { a: string; }", { after: "interface Options { a: number; b?: number; }" }), false);
});

test("a removed member is not an optional addition", async () => {
  assert.equal(await onlyOptionalAdded("interface Options { a: string; b: number; }", { after: "interface Options { a: string; b?: number; }" }), false);
});

test("an optional member made required is not an optional addition", async () => {
  assert.equal(await onlyOptionalAdded("interface Options { a?: string; }", { after: "interface Options { a: string; }" }), false);
});

test("a required member made optional is not an optional addition", async () => {
  assert.equal(await onlyOptionalAdded("interface Options { a: string; }", { after: "interface Options { a?: string; }" }), false);
});

test("a changed extends clause is not an optional addition", async () => {
  assert.equal(await onlyOptionalAdded("interface O extends B { a: string; }", { after: "interface O extends C { a: string; b?: number; }" }), false);
});

test("an added type parameter is not an optional addition", async () => {
  assert.equal(await onlyOptionalAdded("interface O<T> { a: T; }", { after: "interface O<T, U> { a: T; b?: U; }" }), false);
});

test("an added index signature is not an optional addition", async () => {
  assert.equal(await onlyOptionalAdded("interface Options { a: string; }", { after: "interface Options { a: string; [k: string]: unknown; }" }), false);
});

test("an added call signature is not an optional addition", async () => {
  assert.equal(await onlyOptionalAdded("interface Options { a: string; }", { after: "interface Options { a: string; (x: number): void; }" }), false);
});

test("a type alias that becomes an intersection is not an optional addition", async () => {
  assert.equal(await onlyOptionalAdded("type O = A;", { after: "type O = A & { b?: number; };" }), false);
});

test("a type alias that is a union is not an optional addition", async () => {
  assert.equal(await onlyOptionalAdded("type O = A | B;", { after: "type O = A | B | { b?: number; };" }), false);
});

test("an interface that becomes a type alias is not an optional addition", async () => {
  assert.equal(await onlyOptionalAdded("interface O { a: string; }", { after: "type O = { a: string; b?: number; };" }), false);
});

test("identical texts are not an optional addition, since nothing was added", async () => {
  assert.equal(await onlyOptionalAdded("interface O { a: string; }", { after: "interface O { a: string; }" }), false);
});

test("an undefined before is not an optional addition", async () => {
  assert.equal(await onlyOptionalAdded(undefined, { after: "interface O { a?: string; }" }), false);
});

test("an undefined after is not an optional addition", async () => {
  assert.equal(await onlyOptionalAdded("interface O { a: string; }", { after: undefined }), false);
  assert.equal(await onlyOptionalAdded("interface O { a: string; }", {}), false);
});

test("a function declaration gaining an optional parameter is not an optional addition", async () => {
  assert.equal(await onlyOptionalAdded("function f(a: string): void;", { after: "function f(a: string, b?: number): void;" }), false);
});

test("an optional member that duplicates a required name is not an optional addition", async () => {
  assert.equal(await onlyOptionalAdded("interface Options { a: string; }", { after: "interface Options { a: string; a?: number; }" }), false);
});

test("an optional overload that differs from a required method is not an optional addition", async () => {
  assert.equal(await onlyOptionalAdded("interface Options { m(x: string): void; }", { after: "interface Options { m(x: string): void; m?(x: number): void; }" }), false);
});

test("an optional member that duplicates a required member of another type is not an optional addition", async () => {
  assert.equal(await onlyOptionalAdded("interface Options { a: string; b: number; }", { after: "interface Options { a: string; b: number; b?: string; }" }), false);
});

test("a string literal named like a required member is still a required addition", async () => {
  assert.equal(await onlyOptionalAdded('interface S { a: "b?: x"; }', { after: 'interface S { a: "b?: x"; b: number; }' }), false);
});
