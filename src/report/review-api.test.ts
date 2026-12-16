// Adversarial review of #343: apiDelta sides must never split a surrogate pair and must show the differing characters.
import { test } from "node:test";
import assert from "node:assert/strict";
import { apiDelta } from "./api-delta.ts";

/** Asserts that no side of an apiDelta line holds an unpaired UTF-16 surrogate. */
function assertWholePairs(line: string): void {
  const lone = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
  for (const side of line.split(" → ")) assert.ok(!lone.test(side), `lone surrogate in ${JSON.stringify(side)}`);
}

test("emoji differing only in the low surrogate shows both emoji whole", () => {
  assert.equal(apiDelta("😀", { after: "😁" }), "😀 → 😁");
});

test("emoji differing only in the high surrogate shows both emoji whole", () => {
  assert.equal(apiDelta("a\u{1E600}", { after: "a😀" }), "a𞘀 → a😀");
});

test("emoji differing only in the high surrogate with a shared low surrogate at the end (long)", () => {
  const before = "a".repeat(40) + "\u{1E600}" + "b".repeat(5);
  const after = "a".repeat(40) + "😀" + "b".repeat(5);
  assert.equal(apiDelta(before, { after }), `…${"a".repeat(20)}𞘀… → …${"a".repeat(20)}😀…`);
});

test("emoji at the start of a long text with a shared tail keeps the emoji whole", () => {
  const tail = "x".repeat(100);
  assert.equal(apiDelta("😀" + tail, { after: "😁" + tail }), `😀… → 😁…`);
});

test("width cut that would split an astral char at the end keeps the pair whole", () => {
  const before = "a".repeat(30) + "b" + "😀".repeat(40) + "Z";
  const after = "a".repeat(30) + "c" + "😁".repeat(40) + "Y";
  const line = apiDelta(before, { after });
  assertWholePairs(line);
  assert.equal(line, `…${"a".repeat(20)}b${"😀".repeat(29)}… → …${"a".repeat(20)}c${"😁".repeat(29)}…`);
});

test("width cut at the start that would split an astral char keeps the pair whole", () => {
  const before = "😀".repeat(30) + "a" + "x";
  const after = "😀".repeat(30) + "a" + "y";
  assert.equal(apiDelta(before, { after }), `…${"😀".repeat(10)}ax → …${"😀".repeat(10)}ay`);
});

test("prefix of exactly 25 units ending before an astral char keeps the emoji whole", () => {
  assert.equal(apiDelta("a".repeat(25) + "😀", { after: "a".repeat(25) + "😁" }), `…${"a".repeat(20)}😀 → …${"a".repeat(20)}😁`);
});

test("shared astral in long common prefix with differing low surrogate keeps the emoji whole", () => {
  const before = "x".repeat(50) + "😀😀";
  const after = "x".repeat(50) + "😀😁";
  assert.equal(apiDelta(before, { after }), `…${"x".repeat(18)}😀😀 → …${"x".repeat(18)}😀😁`);
});

test("one side is a prefix of the other and ends in a surrogate pair", () => {
  assert.equal(apiDelta("ab😀", { after: "ab😀cd" }), "ab😀 → ab😀cd");
});

test("identical texts show both sides unchanged", () => {
  assert.equal(apiDelta("x😀y", { after: "x😀y" }), "x😀y → x😀y");
});

test("empty before side shows the emoji after side", () => {
  assert.equal(apiDelta(undefined, { after: "😀" }), "∅ → 😀");
});

test("empty after side shows the emoji before side", () => {
  assert.equal(apiDelta("😀", { after: undefined }), "😀 → ∅");
});

test("both sides empty shows the empty marker on each", () => {
  assert.equal(apiDelta("", { after: "" }), "∅ → ∅");
});

test("long differing emoji run, both sides cut, never lone surrogates", () => {
  const before = "p".repeat(31) + "😀".repeat(60) + "q".repeat(31);
  const after = "p".repeat(31) + "😁".repeat(60) + "r".repeat(31);
  assertWholePairs(apiDelta(before, { after }));
});
