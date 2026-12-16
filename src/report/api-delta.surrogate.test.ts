// Review: the width cut must not split a surrogate pair.
import { apiDelta } from "./api-delta.ts";
import { test } from "node:test";
import assert from "node:assert/strict";

function hasLoneSurrogate(text: string) {
  return /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(text);
}

test("review: width cut keeps emoji whole", () => {
  const emojis = "😀".repeat(40);
  const before = `x${emojis}A`;
  const after = `y${emojis}B`;
  const line = apiDelta(before, { after });
  const shownSlice = JSON.stringify(line.slice(55, 65));
  assert.ok(!hasLoneSurrogate(line), `api line holds a lone surrogate: ${shownSlice}`);
});

test("review: boundary 60/61 differing chars", () => {
  const prefix = "p".repeat(30);
  const shortPrefix = "p".repeat(20);
  const as60 = "a".repeat(60);
  const bs60 = "b".repeat(60);
  const as61 = "a".repeat(61);
  assert.equal(apiDelta(`${prefix}${as60}`, { after: `${prefix}${bs60}` }), `…${shortPrefix}${as60} → …${shortPrefix}${bs60}`);
  assert.equal(apiDelta(`${prefix}${as61}`, { after: `${prefix}b` }), `…${shortPrefix}${as60}… → …${shortPrefix}b`);
  assert.equal(apiDelta(undefined, { after: undefined }), "∅ → ∅");
  assert.equal(apiDelta("", { after: "x" }), "∅ → x");
});
