import { test } from "node:test";
import assert from "node:assert/strict";
import { describeSides, markerlessNote, sidesText } from "./sides.ts";
import type { CommitInfo } from "./sides.ts";

const HEAD: CommitInfo = {
  sha: "3f9a1c24b7d05e6a9c1f8e2d4b6a0c3e5f7d9b11",
  subject: "Add retry budget to upload client",
  refs: ["feature/retry-budget"],
};
const BARE: CommitInfo = {
  sha: "c0ffee12ab34cd56ef78901234567890abcdef12",
  subject: "Fix off-by-one in chunk reader",
  refs: [],
};
const TAGGED: CommitInfo = {
  sha: "9b2f4d6e8a0c1357e9b7d5f3a1c8e6d4b2f0a9c7",
  subject: "Add cache eviction by age",
  refs: ["feature/cache", "v2.4.0"],
};

const BASE_TEXT = "the text both sides started from";

test("describeSides: rebase merging a merge commit with no refs names it by sha7", () => {
  const merging: CommitInfo = { sha: BARE.sha, subject: "Merge x", refs: [] };
  assert.deepEqual(describeSides({ operation: "rebase", branch: "topic", onto: TAGGED, merging }), {
    operation: "rebase",
    intro: "Git is rebasing topic onto feature/cache (9b2f4d6).",
    upper: "feature/cache (9b2f4d6), the branch being rebased onto, at HEAD, which has no commit yet",
    lower: "c0ffee1, merged in again by your merge commit",
    base: BASE_TEXT,
  });
});

test("describeSides: rebase onto a commit with two refs names it by the first ref", () => {
  assert.equal(describeSides({ operation: "rebase", branch: "topic", onto: TAGGED }).intro, "Git is rebasing topic onto feature/cache (9b2f4d6).");
});

test("describeSides: revert detached without other names both sides with the reverted commit", () => {
  assert.deepEqual(describeSides({ operation: "revert", head: BARE }), {
    operation: "revert",
    intro: "Git is reverting a commit on a detached HEAD.",
    upper: `the detached HEAD, checked out, at HEAD c0ffee1 "Fix off-by-one in chunk reader"`,
    lower: "the code as it was before the reverted commit, which the revert brings back",
    base: "the code as the reverted commit left it",
  });
});

test("describeSides: cherry-pick without head shows the missing-commit phrase on the upper side", () => {
  assert.deepEqual(describeSides({ operation: "cherry-pick", branch: "topic", other: BARE }), {
    operation: "cherry-pick",
    intro: 'Git is cherry-picking c0ffee1 "Fix off-by-one in chunk reader" onto topic.',
    upper: "topic, checked out, at HEAD, which has no commit yet",
    lower: 'the commit being cherry-picked, c0ffee1 "Fix off-by-one in chunk reader"',
    base: BASE_TEXT,
  });
});

test("describeSides: merge names the first ref of the incoming commit", () => {
  assert.deepEqual(describeSides({ operation: "merge", branch: "main", other: TAGGED }).lower, 'feature/cache (9b2f4d6), being merged in, at 9b2f4d6 "Add cache eviction by age"');
});

test("describeSides: unknown ignores the branch and uses the head only", () => {
  const sides = describeSides({ operation: "unknown", branch: "main", head: HEAD });
  assert.deepEqual(sides.upper, 'HEAD 3f9a1c2 "Add retry budget to upload client"');
  assert.equal(sides.lower, "the change git was applying");
});

test("sidesText: the base line ends in a period and the lines are separated by a single newline", () => {
  const text = sidesText({ operation: "am", intro: "i", upper: "u", lower: "l", base: "b" });
  assert.deepEqual(text.split("\n"), [
    "i",
    "Upper side (after `<<<<<<<`): u.",
    "Lower side (before `>>>>>>>`): l.",
    "Base (under each block): b.",
  ]);
});

test("markerlessNote: stages given out of order are sorted before matching", () => {
  assert.equal(
    markerlessNote([3, 1], { kind: "binary" }),
    "deleted on the upper side, changed on the lower side: keep the lower version (git add) or remove it (git rm)",
  );
});

test("markerlessNote: a single lower stage with kind text gives the lower-only rule", () => {
  assert.equal(
    markerlessNote([3], { kind: "text" }),
    "added on the lower side only (a rename there): keep it (git add) or remove it (git rm)",
  );
});
