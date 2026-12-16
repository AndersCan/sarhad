// Adversarial review of #341: onlyOptionalAdded must key on the full header, export/declare included.
import { test } from "node:test";
import assert from "node:assert/strict";
import { onlyOptionalAdded } from "./optional-members.ts";

test("adding declare alone is not an optional addition", async () => {
  assert.equal(await onlyOptionalAdded("interface O { a: string; }", { after: "declare interface O { a: string; b?: number; }" }), false);
});

test("dropping declare while keeping export is not an optional addition", async () => {
  assert.equal(await onlyOptionalAdded("export declare interface O { a: string; }", { after: "export interface O { a: string; b?: number; }" }), false);
});

test("export with doubled spaces on both sides is the same header", async () => {
  assert.equal(await onlyOptionalAdded("export  interface O { a: string; }", { after: "export  interface O { a: string; b?: number; }" }), true);
});

test("a generic header with a default keeps the optional addition (generics in header)", async () => {
  assert.equal(await onlyOptionalAdded("interface O<T = string> { a: T; }", { after: "interface O<T = string> { a: T; b?: T; }" }), true);
});

test("a changed generic constraint is not an optional addition", async () => {
  assert.equal(await onlyOptionalAdded("interface O<T extends X> { a: T; }", { after: "interface O<T> { a: T; b?: T; }" }), false);
});

test("an exported generic interface that gains export is not an optional addition", async () => {
  assert.equal(await onlyOptionalAdded("interface O<T> { a: T; }", { after: "export interface O<T> { a: T; b?: T; }" }), false);
});

test("export default added to a generic interface is not an optional addition", async () => {
  assert.equal(await onlyOptionalAdded("export interface O<T> { a: T; }", { after: "export default interface O<T> { a: T; b?: T; }" }), false);
});

test("export type alias with a newline before the brace is the same header", async () => {
  assert.equal(await onlyOptionalAdded("export type O =\n{ a: string; }", { after: "export type O = { a: string; b?: number; }" }), true);
});

test("export default on both sides with an added optional member is an optional addition", async () => {
  assert.equal(await onlyOptionalAdded("export default interface O { a: string; }", { after: "export default interface O { a: string; b?: number; }" }), true);
});

test("export default changed to plain export is not an optional addition", async () => {
  assert.equal(await onlyOptionalAdded("export default interface O { a: string; }", { after: "export interface O { a: string; b?: number; }" }), false);
});
