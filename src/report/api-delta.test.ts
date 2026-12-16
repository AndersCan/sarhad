import { test } from "node:test";
import assert from "node:assert/strict";
import { API_SIDE_WIDTH, apiDelta } from "./api-delta.ts";

interface LegacyOptions { after?: string }
interface ReplaceOptions { index: number; char: string }

// Today's cli.ts `delta`, copied with identifiers renamed; the reference for short declarations.
function legacy(before = "", options: LegacyOptions = {}) {
  const after = options.after ?? "";
  let prefixLength = 0; while (prefixLength < before.length && before[prefixLength] === after[prefixLength]) prefixLength++;
  let suffixLength = 0; while (suffixLength < before.length - prefixLength && suffixLength < after.length - prefixLength && before.at(-1 - suffixLength) === after.at(-1 - suffixLength)) suffixLength++;
  function shown(text: string) {
    return (prefixLength > 24 ? "…" + text.slice(prefixLength - 20, text.length - suffixLength) : text.slice(0, text.length - suffixLength)) + (suffixLength ? "…" : "");
  }
  const beforeText = shown(before) || "∅";
  const afterText = shown(after) || "∅";
  return `${beforeText} → ${afterText}`;
}

test("short declarations match the legacy delta output byte for byte", () => {
  const pairs: [string | undefined, string | undefined][] = [
    ["foo(n: number)", "foo(n: string)"],
    [undefined, "export declare const fresh: string;"],
    ["export declare function gone(): void;", undefined],
    ["export declare function change(alpha: number): number;", "export declare function change(alpha: bigint): number;"],
    ["export type Mode = \"read\"", "export type Mode = \"write\""],
  ];
  for (const [before, after] of pairs) {
    assert.equal(apiDelta(before, { after }), legacy(before, { after }), `${before} vs ${after}`);
  }
});

// A 3000-char constant; each pair below differs from BASE in the places named.
const BASE = Array.from({ length: 3000 }, (_, index) => String.fromCharCode(97 + (index % 26))).join("");
function replaceAt(text: string, options: ReplaceOptions) {
  return text.slice(0, options.index) + options.char + text.slice(options.index + 1);
}

test("two far-apart edits in a long constant keep each side short", () => {
  const after = replaceAt(replaceAt(BASE, { index: 100, char: "#" }), { index: 2900, char: "%" });
  const [left, right] = apiDelta(BASE, { after }).split(" → ");
  for (const side of [left, right]) {
    assert.ok(side.length <= 20 + API_SIDE_WIDTH + 2, `side is ${side.length} chars`);
    assert.ok(side.startsWith("…"), side);
    assert.ok(side.endsWith("…"), side);
  }
});

test("a 500-char insertion cuts the after side to the width and ends it with an ellipsis", () => {
  const after = BASE.slice(0, 1500) + "Z".repeat(500) + BASE.slice(1500);
  const [, right] = apiDelta(BASE, { after }).split(" → ");
  assert.ok(right.endsWith("…"), right);
  assert.ok(right.length <= 20 + API_SIDE_WIDTH + 2, `after side is ${right.length} chars`);
  assert.equal(API_SIDE_WIDTH, 60);
});

test("a long changed pair still shows the first differing character on both sides", () => {
  const before = replaceAt(BASE, { index: 100, char: "#" });
  const after = replaceAt(BASE, { index: 100, char: "%" });
  const [left, right] = apiDelta(before, { after }).split(" → ");
  assert.ok(left.includes("#"), left);
  assert.ok(right.includes("%"), right);
});
