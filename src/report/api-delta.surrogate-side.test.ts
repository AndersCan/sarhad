// Repro for #343: a differing emoji high surrogate must not be counted as common suffix.
import { test } from "node:test";
import assert from "node:assert/strict";
import { apiDelta } from "./api-delta.ts";

/** Asserts that neither side of an `apiDelta` line holds an unpaired UTF-16 surrogate. */
function assertNoLoneSurrogate(line: string): void {
  const lone = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
  for (const side of line.split(" → ")) {
    assert.ok(!lone.test(side), `side holds a lone surrogate: ${JSON.stringify(side)}`);
  }
}

test("emoji differing only in high surrogate shows each whole emoji", () => {
  const line = apiDelta("a😀", { after: "a🈀" });
  assertNoLoneSurrogate(line);
  assert.equal(line, "a😀 → a🈀");
});

test("long declaration with emoji differing only in high surrogate keeps both emoji whole", () => {
  const line = apiDelta('export declare const v: "a😀";', { after: 'export declare const v: "a🈀";' });
  assertNoLoneSurrogate(line);
  const [left, right] = line.split(" → ");
  assert.ok(left.includes("😀"), `left side lacks 😀: ${JSON.stringify(left)}`);
  assert.ok(right.includes("🈀"), `right side lacks 🈀: ${JSON.stringify(right)}`);
});
