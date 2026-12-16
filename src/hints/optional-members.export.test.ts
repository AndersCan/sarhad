import { test } from "node:test";
import assert from "node:assert/strict";
import { onlyOptionalAdded } from "./optional-members.ts";

test("dropping export from an interface while adding an optional member is not an optional addition", async () => {
  assert.equal(await onlyOptionalAdded("export interface O { a: string; }", { after: "interface O { a: string; b?: number; }" }), false);
});

test("adding export to an interface while adding an optional member is not an optional addition", async () => {
  assert.equal(await onlyOptionalAdded("interface O { a: string; }", { after: "export interface O { a: string; b?: number; }" }), false);
});

test("dropping export default from an interface while adding an optional member is not an optional addition", async () => {
  assert.equal(await onlyOptionalAdded("export default interface O { a: string; }", { after: "interface O { a: string; b?: number; }" }), false);
});

test("dropping export from an object type alias while adding an optional member is not an optional addition", async () => {
  assert.equal(await onlyOptionalAdded("export type O = { a: string };", { after: "type O = { a: string; b?: number };" }), false);
});

test("an optional member added to an exported interface is an optional addition when export stays", async () => {
  assert.equal(await onlyOptionalAdded("export interface O { a: string; }", { after: "export interface O { a: string; b?: number; }" }), true);
});

test("an optional member added to a non-exported interface is an optional addition when export stays absent", async () => {
  assert.equal(await onlyOptionalAdded("interface O { a: string; }", { after: "interface O { a: string; b?: number; }" }), true);
});
