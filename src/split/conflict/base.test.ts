import { test } from "node:test";
import assert from "node:assert/strict";
import { baseMarkdown, blockBases } from "./base.ts";

function working(...lines: string[]) {
  return lines.join("\n");
}

test("blockBases: a one-to-one block shows the rendered base lines", () => {
  const work = working("<<<<<<< HEAD", "ours1", "=======", "theirs1", ">>>>>>> abc1234 (subject)");
  const rendered = working(
    "<<<<<<< ours",
    "ours1",
    "||||||| base",
    "base1",
    "base2",
    "=======",
    "theirs1",
    ">>>>>>> theirs",
  );
  assert.deepEqual(blockBases({ working: work, workingMarkerSize: 7, rendered, renderedMarkerSize: 7 }), [
    { kind: "shown", lines: ["base1", "base2"], alsoCovers: [] },
  ]);
});

test("blockBases: a block whose base has no lines is shown with none", () => {
  const work = working("<<<<<<< HEAD", "ours1", "=======", "theirs1", ">>>>>>> abc1234 (subject)");
  const rendered = working("<<<<<<< ours", "ours1", "||||||| base", "=======", "theirs1", ">>>>>>> theirs");
  const [block] = blockBases({ working: work, workingMarkerSize: 7, rendered, renderedMarkerSize: 7 });
  assert.equal(block?.kind, "shown");
  assert.deepEqual(block, { kind: "shown", lines: [], alsoCovers: [] });
});

test("blockBases: a block with its own base section is inline", () => {
  const work = working(
    "<<<<<<< HEAD",
    "ours1",
    "||||||| base",
    "base1",
    "=======",
    "theirs1",
    ">>>>>>> abc1234 (subject)",
  );
  const rendered = work.replace("HEAD", "ours").replace("abc1234 (subject)", "theirs");
  assert.equal(blockBases({ working: work, workingMarkerSize: 7, rendered, renderedMarkerSize: 7 })[0]?.kind, "inline");
});

test("blockBases: a block with no closing marker is unknown", () => {
  const work = working("<<<<<<< HEAD", "ours1", "=======", "theirs1");
  const [block] = blockBases({ working: work, workingMarkerSize: 7, rendered: work, renderedMarkerSize: 7 });
  assert.equal(block?.kind, "unknown");
});

test("blockBases: a text with no conflict blocks gives an empty list", () => {
  const plain = "const a = 1;\n";
  assert.deepEqual(blockBases({ working: plain, workingMarkerSize: 7, rendered: plain, renderedMarkerSize: 7 }), []);
});

function bigOf(char: string) {
  return char.repeat(9);
}

test("blockBases: a one-to-one block at marker size 9 is shown", () => {
  const big = bigOf;
  const work = working(`${big("<")} HEAD`, "ours1", big("="), "theirs1", `${big(">")} abc1234 (subject)`);
  const rendered = working(
    `${big("<")} ours`,
    "ours1",
    `${big("|")} base`,
    "base1",
    big("="),
    "theirs1",
    `${big(">")} theirs`,
  );
  assert.deepEqual(blockBases({ working: work, workingMarkerSize: 9, rendered, renderedMarkerSize: 9 }), [
    { kind: "shown", lines: ["base1"], alsoCovers: [] },
  ]);
});

test("baseMarkdown: shown lines appear in a fence under a label", () => {
  const markdown = baseMarkdown({ kind: "shown", lines: ["base1", "base2"], alsoCovers: [] });
  assert.ok(markdown.startsWith("Base:"));
  assert.ok(markdown.includes("base1\nbase2"));
});

test("baseMarkdown: unknown names the reason", () => {
  const markdown = baseMarkdown({ kind: "unknown", why: "its closing marker is missing" });
  assert.ok(markdown.includes("its closing marker is missing"));
});
