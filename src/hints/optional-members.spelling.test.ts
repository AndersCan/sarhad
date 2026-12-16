// Adversarial review: name clashes in another spelling must keep the hint.
import { test } from "node:test";
import assert from "node:assert/strict";
import { onlyOptionalAdded } from "./optional-members.ts";

const cases: [string, string, string][] = [
  ["quoted string clashes with identifier", "export interface I { a: string; }", `export interface I { a: string; "a"?: number; }`],
  ["single-quoted clashes with identifier", "export interface I { a: string; }", `export interface I { a: string; 'a'?: number; }`],
  ["quoted number clashes with numeric", "export interface I { 1: string; }", `export interface I { 1: string; "1"?: number; }`],
  ["numeric spellings clash", "export interface I { 1: string; }", `export interface I { 1: string; 1.0?: number; }`],
  ["quoted method name clashes with method", "export interface I { f(x: string): void; }", `export interface I { f(x: string): void; "f"?(y: number): void; }`],
];

for (const [name, before, after] of cases) {
  test(`review: ${name}`, async () => {
    assert.equal(await onlyOptionalAdded(before, { after }), false, `suppressed a redeclaration: ${after}`);
  });
}

test("review: a quoted optional overload added to an optional method (compiles, breaks implementers)", async () => {
  const before = "export interface I { f?(x: string): void; }";
  assert.equal(await onlyOptionalAdded(before, { after: "export interface I { f?(x: string): void; f?(y: number): void; }" }), false, "control");
  assert.equal(await onlyOptionalAdded(before, { after: `export interface I { f?(x: string): void; "f"?(y: number): void; }` }), false, "quoted overload suppressed");
});
