import { test } from "node:test";
import assert from "node:assert/strict";
import { baseMarkdown, blockBases } from "./base.ts";

/**
 * UNDECIDED: when blockBases returns kind "added" or "dropped"; the contract never says it does.
 * UNDECIDED: which why wins when one block meets several rules (no base section, views differ, no block here).
 * UNDECIDED: whether an inline block takes part in a group, so its rendered blocks link shown blocks to others.
 */

function text(...lines: string[]) {
  return lines.join("\n");
}

function big(char: string) {
  return char.repeat(9);
}

const WORKING_ONE = text("<<<<<<< HEAD", "ours1", "=======", "theirs1", ">>>>>>> abc1234 (subject)");
const RENDERED_ONE = text(
  "<<<<<<< ours",
  "ours1",
  "||||||| base",
  "base1",
  "=======",
  "theirs1",
  ">>>>>>> theirs",
);

test("blockBases: a one-to-one block is shown with its rendered base lines", () => {
  assert.deepEqual(blockBases({ working: WORKING_ONE, workingMarkerSize: 7, rendered: RENDERED_ONE, renderedMarkerSize: 7 }), [
    { kind: "shown", lines: ["base1"], alsoCovers: [] },
  ]);
});

test("blockBases: two zdiff3 blocks joined into one working block show the base from the first through the second, unchanged lines between", () => {
  const working = text(
    "export function f() {",
    "<<<<<<< HEAD",
    "  return b + a;",
    "}",
    "",
    "export function f() {",
    "  return 2;",
    "=======",
    "  return a * b;",
    "}",
    "",
    "export function f() {",
    "  return 3;",
    ">>>>>>> abc1234 (subject)",
    "}",
  );
  const rendered = text(
    "export function f() {",
    "<<<<<<< ours",
    "  return b + a;",
    "||||||| base",
    "  return a + b;",
    "=======",
    "  return a * b;",
    ">>>>>>> theirs",
    "}",
    "",
    "export function f() {",
    "<<<<<<< ours",
    "  return 2;",
    "||||||| base",
    "  return 1;",
    "=======",
    "  return 3;",
    ">>>>>>> theirs",
    "}",
  );
  assert.deepEqual(blockBases({ working, workingMarkerSize: 7, rendered, renderedMarkerSize: 7 }), [
    {
      kind: "shown",
      lines: ["  return a + b;", "}", "", "export function f() {", "  return 1;"],
      alsoCovers: [],
    },
  ]);
});

test("blockBases: a chain group (rendered block split over two working blocks, the second joined to the next rendered block) shows the same lines to each and names the other in alsoCovers", () => {
  const working = text(
    "<<<<<<< HEAD",
    "a1",
    "=======",
    "b1",
    ">>>>>>> abc1234 (subject)",
    "keep",
    "<<<<<<< HEAD",
    "a2",
    "mid",
    "c",
    "=======",
    "b2",
    "mid",
    "d",
    ">>>>>>> abc1234 (subject)",
  );
  const rendered = text(
    "<<<<<<< ours",
    "a1",
    "keep",
    "a2",
    "||||||| base",
    "x1",
    "x2",
    "=======",
    "b1",
    "keep",
    "b2",
    ">>>>>>> theirs",
    "mid",
    "<<<<<<< ours",
    "c",
    "||||||| base",
    "y1",
    "=======",
    "d",
    ">>>>>>> theirs",
  );
  assert.deepEqual(blockBases({ working, workingMarkerSize: 7, rendered, renderedMarkerSize: 7 }), [
    { kind: "shown", lines: ["x1", "x2", "mid", "y1"], alsoCovers: [{ start: 7, end: 15 }] },
    { kind: "shown", lines: ["x1", "x2", "mid", "y1"], alsoCovers: [{ start: 1, end: 5 }] },
  ]);
});

test("blockBases: a working block shares a line with a rendered block through its theirs side alone", () => {
  const working = text(
    "<<<<<<< HEAD",
    "a",
    "=======",
    "x",
    ">>>>>>> abc1234 (subject)",
    "u",
    "<<<<<<< HEAD",
    "=======",
    "y",
    ">>>>>>> abc1234 (subject)",
  );
  const rendered = text(
    "<<<<<<< ours",
    "a",
    "||||||| base",
    "base",
    "=======",
    "x",
    ">>>>>>> theirs",
    "u",
    "<<<<<<< ours",
    "||||||| base",
    "bb",
    "=======",
    "y",
    ">>>>>>> theirs",
  );
  assert.deepEqual(blockBases({ working, workingMarkerSize: 7, rendered, renderedMarkerSize: 7 }), [
    { kind: "shown", lines: ["base"], alsoCovers: [] },
    { kind: "shown", lines: ["bb"], alsoCovers: [] },
  ]);
});

test("blockBases: a block with a base marker is inline", () => {
  const working = text("<<<<<<< HEAD", "ours1", "||||||| merged common ancestors", "base1", "=======", "theirs1", ">>>>>>> abc1234 (subject)");
  assert.deepEqual(blockBases({ working, workingMarkerSize: 7, rendered: RENDERED_ONE, renderedMarkerSize: 7 }), [{ kind: "inline" }]);
});

test("blockBases: inline is checked before a missing closing marker", () => {
  const working = text("<<<<<<< HEAD", "ours1", "||||||| merged common ancestors", "base1", "=======", "theirs1");
  assert.deepEqual(blockBases({ working, workingMarkerSize: 7, rendered: RENDERED_ONE, renderedMarkerSize: 7 }), [{ kind: "inline" }]);
});

test("blockBases: a block with no closing marker is unknown, its closing marker is missing", () => {
  const working = text("<<<<<<< HEAD", "ours1", "=======", "theirs1");
  assert.deepEqual(blockBases({ working, workingMarkerSize: 7, rendered: RENDERED_ONE, renderedMarkerSize: 7 }), [
    { kind: "unknown", why: "its closing marker is missing" },
  ]);
});

test("blockBases: a rendered block with no base marker makes every other block unknown, no base section", () => {
  const rendered = text("<<<<<<< ours", "ours1", "=======", "theirs1", ">>>>>>> theirs");
  assert.deepEqual(blockBases({ working: WORKING_ONE, workingMarkerSize: 7, rendered, renderedMarkerSize: 7 }), [
    { kind: "unknown", why: "git's re-created conflict has no base section" },
  ]);
});

test("blockBases: differing ours views make every other block unknown, the file no longer matches", () => {
  const rendered = text(
    "<<<<<<< ours",
    "ours1 changed",
    "||||||| base",
    "base1",
    "=======",
    "theirs1",
    ">>>>>>> theirs",
  );
  assert.deepEqual(blockBases({ working: WORKING_ONE, workingMarkerSize: 7, rendered, renderedMarkerSize: 7 }), [
    { kind: "unknown", why: "the file no longer matches the conflict git wrote" },
  ]);
});

test("blockBases: differing theirs views make every other block unknown, the file no longer matches", () => {
  const rendered = text(
    "<<<<<<< ours",
    "ours1",
    "||||||| base",
    "base1",
    "=======",
    "theirs1 changed",
    ">>>>>>> theirs",
  );
  assert.deepEqual(blockBases({ working: WORKING_ONE, workingMarkerSize: 7, rendered, renderedMarkerSize: 7 }), [
    { kind: "unknown", why: "the file no longer matches the conflict git wrote" },
  ]);
});

test("blockBases: a working block whose two sides are empty shares no line, so no rendered block belongs to it; an unclaimed rendered block is ignored", () => {
  const working = text("<<<<<<< HEAD", "=======", ">>>>>>> abc1234 (subject)");
  const rendered = text("<<<<<<< ours", "||||||| base", "base", "=======", ">>>>>>> theirs");
  assert.deepEqual(blockBases({ working, workingMarkerSize: 7, rendered, renderedMarkerSize: 7 }), [
    { kind: "unknown", why: "git's re-created conflict has no block here" },
  ]);
});

test("blockBases: an empty base (zero lines) is shown with no lines", () => {
  const rendered = text("<<<<<<< ours", "ours1", "||||||| base", "=======", "theirs1", ">>>>>>> theirs");
  assert.deepEqual(blockBases({ working: WORKING_ONE, workingMarkerSize: 7, rendered, renderedMarkerSize: 7 }), [
    { kind: "shown", lines: [], alsoCovers: [] },
  ]);
});

test("blockBases: a base of one empty line is shown as one empty line", () => {
  const rendered = text("<<<<<<< ours", "ours1", "||||||| base", "", "=======", "theirs1", ">>>>>>> theirs");
  assert.deepEqual(blockBases({ working: WORKING_ONE, workingMarkerSize: 7, rendered, renderedMarkerSize: 7 }), [
    { kind: "shown", lines: [""], alsoCovers: [] },
  ]);
});

test("blockBases: CRLF lines keep their CR in the shown lines", () => {
  const working = ["<<<<<<< HEAD\r", "ours1\r", "=======\r", "theirs1\r", ">>>>>>> abc1234 (subject)\r"].join("\n");
  const rendered = ["<<<<<<< ours\r", "ours1\r", "||||||| base\r", "base1\r", "=======\r", "theirs1\r", ">>>>>>> theirs\r"].join("\n");
  assert.deepEqual(blockBases({ working, workingMarkerSize: 7, rendered, renderedMarkerSize: 7 }), [
    { kind: "shown", lines: ["base1\r"], alsoCovers: [] },
  ]);
});

test("blockBases: a content line of ======= after the middle marker is theirs text, not a marker", () => {
  const working = text("<<<<<<< HEAD", "ours1", "=======", "theirs1", "=======", "theirs2", ">>>>>>> abc1234 (subject)");
  const rendered = text(
    "<<<<<<< ours",
    "ours1",
    "||||||| base",
    "base1",
    "=======",
    "theirs1",
    "=======",
    "theirs2",
    ">>>>>>> theirs",
  );
  assert.deepEqual(blockBases({ working, workingMarkerSize: 7, rendered, renderedMarkerSize: 7 }), [
    { kind: "shown", lines: ["base1"], alsoCovers: [] },
  ]);
});

test("blockBases: markers are read at the given marker size; a 7-character line is text in a 9-character file", () => {
  const working = text(
    `${big("<")} HEAD`,
    "ours1",
    "=======",
    big("="),
    "theirs1",
    `${big(">")} abc1234 (subject)`,
  );
  const rendered = text(
    `${big("<")} ours`,
    "ours1",
    "=======",
    `${big("|")} base`,
    "base1",
    big("="),
    "theirs1",
    `${big(">")} theirs`,
  );
  assert.deepEqual(blockBases({ working, workingMarkerSize: 9, rendered, renderedMarkerSize: 9 }), [
    { kind: "shown", lines: ["base1"], alsoCovers: [] },
  ]);
});

test("blockBases: a text with no conflict blocks gives an empty list", () => {
  const plain = "export const a = 1;\n";
  assert.deepEqual(blockBases({ working: plain, workingMarkerSize: 7, rendered: plain, renderedMarkerSize: 7 }), []);
});

test("baseMarkdown: shown with no lines reads as empty, both sides added these lines", () => {
  assert.equal(baseMarkdown({ kind: "shown", lines: [], alsoCovers: [] }), "Base: empty; both sides added these lines.");
});

test("baseMarkdown: shown lines are a label, a blank line, then the lines in a fence", () => {
  assert.equal(baseMarkdown({ kind: "shown", lines: ["a", "b"], alsoCovers: [] }), "Base:\n\n```\na\nb\n```");
});

test("baseMarkdown: one alsoCovers names the block in the label", () => {
  assert.equal(
    baseMarkdown({ kind: "shown", lines: ["x"], alsoCovers: [{ start: 3, end: 9 }] }),
    "Base, shared with the block at lines 3-9:\n\n```\nx\n```",
  );
});

test("baseMarkdown: two alsoCovers name the blocks in the label, joined by comma", () => {
  assert.equal(
    baseMarkdown({
      kind: "shown",
      lines: ["x"],
      alsoCovers: [
        { start: 3, end: 9 },
        { start: 20, end: 31 },
      ],
    }),
    "Base, shared with the blocks at lines 3-9, 20-31:\n\n```\nx\n```",
  );
});

test("baseMarkdown: shown with no lines and one alsoCovers uses the same label", () => {
  assert.equal(
    baseMarkdown({ kind: "shown", lines: [], alsoCovers: [{ start: 3, end: 9 }] }),
    "Base, shared with the block at lines 3-9: empty; both sides added these lines.",
  );
});

test("baseMarkdown: a text holding ``` gets a fence of four backticks", () => {
  assert.equal(baseMarkdown({ kind: "shown", lines: ["```ts", "x", "```"], alsoCovers: [] }), "Base:\n\n````\n```ts\nx\n```\n````");
});

test("baseMarkdown: a text whose longest backtick run is two keeps the three-backtick fence", () => {
  assert.equal(baseMarkdown({ kind: "shown", lines: ["a ``b`` c"], alsoCovers: [] }), "Base:\n\n```\na ``b`` c\n```");
});

test("baseMarkdown: a base of one empty line is a fence, an empty line, a fence", () => {
  assert.equal(baseMarkdown({ kind: "shown", lines: [""], alsoCovers: [] }), "Base:\n\n```\n\n```");
});

test("baseMarkdown: inline names the markers in the block", () => {
  assert.equal(baseMarkdown({ kind: "inline" }), "Base: in the block, between `|||||||` and `=======`.");
});

test("baseMarkdown: added says both sides added this file", () => {
  assert.equal(baseMarkdown({ kind: "added" }), "Base: none; both sides added this file.");
});

test("baseMarkdown: unknown gives the why", () => {
  assert.equal(
    baseMarkdown({ kind: "unknown", why: "git's re-created conflict has no base section" }),
    "Base: not shown; git's re-created conflict has no base section.",
  );
});

test("baseMarkdown: dropped says the block and its base are over the token budget", () => {
  assert.equal(baseMarkdown({ kind: "dropped" }), "Base: left out; the block and its base together are over --max-tokens.");
});
