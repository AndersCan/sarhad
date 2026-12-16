import { test } from "node:test";
import assert from "node:assert/strict";
import { describeSides, markerlessNote, sidesText } from "./sides.ts";
import type { CommitInfo, Sides } from "./sides.ts";

const HEAD: CommitInfo = {
  sha: "3f9a1c24b7d05e6a9c1f8e2d4b6a0c3e5f7d9b11",
  subject: "Add retry budget to upload client",
  refs: ["feature/retry-budget"],
};
const ONTO: CommitInfo = {
  sha: "a81d0e6f2c4b9735d1e0a8f6c2b4d9e7f3a1c5b0",
  subject: "Merge pull request #412 from acme/cache-layer",
  refs: ["main"],
};
const OTHER: CommitInfo = {
  sha: "c0ffee12ab34cd56ef78901234567890abcdef12",
  subject: "Fix off-by-one in chunk reader",
  refs: [],
};
const MERGING: CommitInfo = {
  sha: "5d2e8b9a1f0c7364e5d2b8a9f1c0e7d6b5a4f3e2",
  subject: "Merge branch 'release/2.4' into feature/retry-budget",
  refs: ["release/2.4"],
};
const CACHE: CommitInfo = {
  sha: "9b2f4d6e8a0c1357e9b7d5f3a1c8e6d4b2f0a9c7",
  subject: "Add cache eviction by age",
  refs: ["feature/cache", "v2.4.0"],
};

const BASE_TEXT = "the text both sides started from";
const HEAD_TEXT = 'HEAD 3f9a1c2 "Add retry budget to upload client"';
const OTHER_TEXT = 'c0ffee1 "Fix off-by-one in chunk reader"';
const CHECKED_OUT = `feature/retry-budget, checked out, at ${HEAD_TEXT}`;
const DETACHED_CHECKED_OUT = `the detached HEAD, checked out, at ${HEAD_TEXT}`;

// describeSides: rebase

test("describeSides: rebase with branch, head, onto and other, sha differs from onto", () => {
  assert.deepEqual(describeSides({ operation: "rebase", branch: "feature/retry-budget", head: HEAD, onto: ONTO, other: OTHER }), {
    operation: "rebase",
    intro: "Git is rebasing feature/retry-budget onto main (a81d0e6).",
    upper: `main (a81d0e6), the branch being rebased onto, at ${HEAD_TEXT}, with the commits this rebase already replayed`,
    lower: `your commit ${OTHER_TEXT} from feature/retry-budget, being replayed onto it`,
    base: BASE_TEXT,
  });
});

test("describeSides: rebase detached, onto is a commit without refs, lower drops the branch clause", () => {
  const onto: CommitInfo = { sha: ONTO.sha, subject: ONTO.subject, refs: [] };
  assert.deepEqual(describeSides({ operation: "rebase", head: HEAD, onto, other: OTHER }), {
    operation: "rebase",
    intro: "Git is rebasing a detached HEAD onto a81d0e6.",
    upper: `a81d0e6, the commit being rebased onto, at ${HEAD_TEXT}, with the commits this rebase already replayed`,
    lower: `your commit ${OTHER_TEXT}, being replayed onto it`,
    base: BASE_TEXT,
  });
});

test("describeSides: rebase without onto, the new base and no appended clause", () => {
  assert.deepEqual(describeSides({ operation: "rebase", branch: "feature/retry-budget", head: HEAD, other: OTHER }), {
    operation: "rebase",
    intro: "Git is rebasing feature/retry-budget.",
    upper: `the new base, at ${HEAD_TEXT}`,
    lower: `your commit ${OTHER_TEXT} from feature/retry-budget, being replayed onto it`,
    base: BASE_TEXT,
  });
});

test("describeSides: rebase without other, lower is an unnamed commit", () => {
  assert.deepEqual(describeSides({ operation: "rebase", branch: "feature/retry-budget", head: HEAD, onto: ONTO }), {
    operation: "rebase",
    intro: "Git is rebasing feature/retry-budget onto main (a81d0e6).",
    upper: `main (a81d0e6), the branch being rebased onto, at ${HEAD_TEXT}, with the commits this rebase already replayed`,
    lower: "your commit, being replayed onto it",
    base: BASE_TEXT,
  });
});

test("describeSides: rebase without head, onto is named and no appended clause", () => {
  assert.deepEqual(describeSides({ operation: "rebase", branch: "feature/retry-budget", onto: ONTO, other: OTHER }), {
    operation: "rebase",
    intro: "Git is rebasing feature/retry-budget onto main (a81d0e6).",
    upper: "main (a81d0e6), the branch being rebased onto, at HEAD, which has no commit yet",
    lower: `your commit ${OTHER_TEXT} from feature/retry-budget, being replayed onto it`,
    base: BASE_TEXT,
  });
});

test("describeSides: rebase with head sha equal to onto sha, no appended clause", () => {
  assert.deepEqual(describeSides({ operation: "rebase", branch: "feature/retry-budget", head: ONTO, onto: ONTO, other: OTHER }), {
    operation: "rebase",
    intro: "Git is rebasing feature/retry-budget onto main (a81d0e6).",
    upper: 'main (a81d0e6), the branch being rebased onto, at HEAD a81d0e6 "Merge pull request #412 from acme/cache-layer"',
    lower: `your commit ${OTHER_TEXT} from feature/retry-budget, being replayed onto it`,
    base: BASE_TEXT,
  });
});

test("describeSides: rebase with merging and other, lower names the merge commit", () => {
  assert.deepEqual(
    describeSides({
      operation: "rebase",
      branch: "feature/retry-budget",
      head: HEAD,
      onto: ONTO,
      other: OTHER,
      merging: MERGING,
    }),
    {
      operation: "rebase",
      intro: "Git is rebasing feature/retry-budget onto main (a81d0e6).",
      upper: `main (a81d0e6), the branch being rebased onto, at ${HEAD_TEXT}, with the commits this rebase already replayed`,
      lower: `release/2.4 (5d2e8b9), merged in again by your merge commit ${OTHER_TEXT}`,
      base: BASE_TEXT,
    },
  );
});

test("describeSides: rebase with merging and no other, lower ends at by your merge commit", () => {
  assert.deepEqual(
    describeSides({ operation: "rebase", branch: "feature/retry-budget", head: HEAD, onto: ONTO, merging: MERGING }),
    {
      operation: "rebase",
      intro: "Git is rebasing feature/retry-budget onto main (a81d0e6).",
      upper: `main (a81d0e6), the branch being rebased onto, at ${HEAD_TEXT}, with the commits this rebase already replayed`,
      lower: "release/2.4 (5d2e8b9), merged in again by your merge commit",
      base: BASE_TEXT,
    },
  );
});

test("describeSides: rebase with no optional fields, detached and nothing named", () => {
  assert.deepEqual(describeSides({ operation: "rebase" }), {
    operation: "rebase",
    intro: "Git is rebasing a detached HEAD.",
    upper: "the new base, at HEAD, which has no commit yet",
    lower: "your commit, being replayed onto it",
    base: BASE_TEXT,
  });
});

// describeSides: merge

test("describeSides: merge with other that has refs, named uses the first ref", () => {
  assert.deepEqual(describeSides({ operation: "merge", branch: "feature/retry-budget", head: HEAD, other: CACHE }), {
    operation: "merge",
    intro: "Git is merging feature/cache (9b2f4d6) into feature/retry-budget.",
    upper: CHECKED_OUT,
    lower: 'feature/cache (9b2f4d6), being merged in, at 9b2f4d6 "Add cache eviction by age"',
    base: BASE_TEXT,
  });
});

test("describeSides: merge detached with other that has no refs", () => {
  assert.deepEqual(describeSides({ operation: "merge", head: HEAD, other: OTHER }), {
    operation: "merge",
    intro: "Git is merging c0ffee1 into a detached HEAD.",
    upper: DETACHED_CHECKED_OUT,
    lower: `c0ffee1, being merged in, at ${OTHER_TEXT}`,
    base: BASE_TEXT,
  });
});

test("describeSides: merge without other and without head", () => {
  assert.deepEqual(describeSides({ operation: "merge", branch: "feature/retry-budget" }), {
    operation: "merge",
    intro: "Git is merging another branch into feature/retry-budget.",
    upper: "feature/retry-budget, checked out, at HEAD, which has no commit yet",
    lower: "the branch being merged in",
    base: BASE_TEXT,
  });
});

// describeSides: cherry-pick

test("describeSides: cherry-pick with branch, head and other", () => {
  assert.deepEqual(describeSides({ operation: "cherry-pick", branch: "feature/retry-budget", head: HEAD, other: OTHER }), {
    operation: "cherry-pick",
    intro: `Git is cherry-picking ${OTHER_TEXT} onto feature/retry-budget.`,
    upper: CHECKED_OUT,
    lower: `the commit being cherry-picked, ${OTHER_TEXT}`,
    base: BASE_TEXT,
  });
});

test("describeSides: cherry-pick detached without other", () => {
  assert.deepEqual(describeSides({ operation: "cherry-pick", head: HEAD }), {
    operation: "cherry-pick",
    intro: "Git is cherry-picking a commit onto a detached HEAD.",
    upper: DETACHED_CHECKED_OUT,
    lower: "the commit being cherry-picked",
    base: BASE_TEXT,
  });
});

// describeSides: revert

test("describeSides: revert with branch, head and other names the reverted commit by sha7 in lower and base", () => {
  assert.deepEqual(describeSides({ operation: "revert", branch: "feature/retry-budget", head: HEAD, other: OTHER }), {
    operation: "revert",
    intro: `Git is reverting ${OTHER_TEXT} on feature/retry-budget.`,
    upper: CHECKED_OUT,
    lower: "the code as it was before c0ffee1, which the revert brings back",
    base: "the code as c0ffee1 left it",
  });
});

test("describeSides: revert detached without other", () => {
  assert.deepEqual(describeSides({ operation: "revert", head: HEAD }), {
    operation: "revert",
    intro: "Git is reverting a commit on a detached HEAD.",
    upper: DETACHED_CHECKED_OUT,
    lower: "the code as it was before the reverted commit, which the revert brings back",
    base: "the code as the reverted commit left it",
  });
});

// describeSides: am

test("describeSides: am with branch and head", () => {
  assert.deepEqual(describeSides({ operation: "am", branch: "feature/retry-budget", head: HEAD }), {
    operation: "am",
    intro: "Git is applying a patch (git am) to feature/retry-budget.",
    upper: CHECKED_OUT,
    lower: "the patch being applied",
    base: BASE_TEXT,
  });
});

test("describeSides: am detached without head", () => {
  assert.deepEqual(describeSides({ operation: "am" }), {
    operation: "am",
    intro: "Git is applying a patch (git am) to a detached HEAD.",
    upper: "the detached HEAD, checked out, at HEAD, which has no commit yet",
    lower: "the patch being applied",
    base: BASE_TEXT,
  });
});

// describeSides: unknown

test("describeSides: unknown with head", () => {
  assert.deepEqual(describeSides({ operation: "unknown", head: HEAD }), {
    operation: "unknown",
    intro:
      "Git records no rebase, merge, cherry-pick or revert in progress, so the lower side is unnamed (git merge --squash, cherry-pick -n, stash apply and checkout --merge leave conflicts like this).",
    upper: HEAD_TEXT,
    lower: "the change git was applying",
    base: BASE_TEXT,
  });
});

test("describeSides: unknown without head", () => {
  assert.deepEqual(describeSides({ operation: "unknown" }), {
    operation: "unknown",
    intro:
      "Git records no rebase, merge, cherry-pick or revert in progress, so the lower side is unnamed (git merge --squash, cherry-pick -n, stash apply and checkout --merge leave conflicts like this).",
    upper: "HEAD, which has no commit yet",
    lower: "the change git was applying",
    base: BASE_TEXT,
  });
});

// describeSides: subjects and ref names used as given

test("describeSides: subject with quotes and a backslash is used as given, not escaped", () => {
  const head: CommitInfo = {
    sha: HEAD.sha,
    subject: 'Escape "quotes" and back\\slash in paths',
    refs: [],
  };
  assert.deepEqual(describeSides({ operation: "cherry-pick", branch: "feature/retry-budget", head, other: OTHER }), {
    operation: "cherry-pick",
    intro: `Git is cherry-picking ${OTHER_TEXT} onto feature/retry-budget.`,
    upper:
      'feature/retry-budget, checked out, at HEAD 3f9a1c2 "Escape "quotes" and back\\slash in paths"',
    lower: `the commit being cherry-picked, ${OTHER_TEXT}`,
    base: BASE_TEXT,
  });
});

// sidesText

test("sidesText: rebase sides join four lines with newlines and no trailing newline", () => {
  const sides: Sides = {
    operation: "rebase",
    intro: "Git is rebasing feature/retry-budget onto main (a81d0e6).",
    upper: `main (a81d0e6), the branch being rebased onto, at ${HEAD_TEXT}`,
    lower: `your commit ${OTHER_TEXT} from feature/retry-budget, being replayed onto it`,
    base: BASE_TEXT,
  };
  assert.deepEqual(
    sidesText(sides),
    "Git is rebasing feature/retry-budget onto main (a81d0e6).\n" +
      `Upper side (after \`<<<<<<<\`): main (a81d0e6), the branch being rebased onto, at ${HEAD_TEXT}.\n` +
      `Lower side (before \`>>>>>>>\`): your commit ${OTHER_TEXT} from feature/retry-budget, being replayed onto it.\n` +
      "Base (under each block): the text both sides started from.",
  );
});

test("sidesText: revert sides with a sha7 base", () => {
  const sides: Sides = {
    operation: "revert",
    intro: `Git is reverting ${OTHER_TEXT} on feature/retry-budget.`,
    upper: CHECKED_OUT,
    lower: "the code as it was before c0ffee1, which the revert brings back",
    base: "the code as c0ffee1 left it",
  };
  assert.deepEqual(
    sidesText(sides),
    `Git is reverting ${OTHER_TEXT} on feature/retry-budget.\n` +
      `Upper side (after \`<<<<<<<\`): ${CHECKED_OUT}.\n` +
      "Lower side (before `>>>>>>>`): the code as it was before c0ffee1, which the revert brings back.\n" +
      "Base (under each block): the code as c0ffee1 left it.",
  );
});

// markerlessNote

const RULE_BOTH_RENAMED =
  "deleted on both sides (each side renamed it): remove it (git rm) once the new names are resolved";
const RULE_WORKTREE_DELETED =
  "deleted in the working tree: take the upper side (git checkout --ours), the lower side (git checkout --theirs) or remove it (git rm)";
const RULE_UPPER_ONLY = "added on the upper side only (a rename there): keep it (git add) or remove it (git rm)";
const RULE_LOWER_ONLY = "added on the lower side only (a rename there): keep it (git add) or remove it (git rm)";
const RULE_UPPER_CHANGED =
  "changed on the upper side, deleted on the lower side: keep the upper version (git add) or remove it (git rm)";
const RULE_LOWER_CHANGED =
  "deleted on the upper side, changed on the lower side: keep the lower version (git add) or remove it (git rm)";
const RULE_LINK =
  "a symlink or submodule conflict, no markers: take the upper side (git checkout --ours) or the lower side (git checkout --theirs), then git add";
const RULE_BINARY =
  "a binary file, no markers: take the upper side (git checkout --ours) or the lower side (git checkout --theirs), then git add";
const RULE_TEXT =
  "no conflict markers (a file mode conflict or a merge driver's result): keep the file or take one side (git checkout --ours or --theirs), then git add";

test("markerlessNote: stages [1] with kind text gives the both-sides-renamed rule", () => {
  assert.deepEqual(markerlessNote([1], { kind: "text" }), RULE_BOTH_RENAMED);
});

test("markerlessNote: stages [1] with kind missing, the first rule wins over the missing rule", () => {
  assert.deepEqual(markerlessNote([1], { kind: "missing" }), RULE_BOTH_RENAMED);
});

test("markerlessNote: stages [1] with kind link, the first rule wins over the link rule", () => {
  assert.deepEqual(markerlessNote([1], { kind: "link" }), RULE_BOTH_RENAMED);
});

test("markerlessNote: stages [2] with kind missing, the missing rule wins over the upper-only rule", () => {
  assert.deepEqual(markerlessNote([2], { kind: "missing" }), RULE_WORKTREE_DELETED);
});

test("markerlessNote: stages [3] with kind missing gives the missing rule", () => {
  assert.deepEqual(markerlessNote([3], { kind: "missing" }), RULE_WORKTREE_DELETED);
});

test("markerlessNote: stages [1, 2] with kind missing gives the missing rule", () => {
  assert.deepEqual(markerlessNote([1, 2], { kind: "missing" }), RULE_WORKTREE_DELETED);
});

test("markerlessNote: stages [1, 3] with kind missing gives the missing rule", () => {
  assert.deepEqual(markerlessNote([1, 3], { kind: "missing" }), RULE_WORKTREE_DELETED);
});

test("markerlessNote: stages [1, 2, 3] with kind missing gives the missing rule", () => {
  assert.deepEqual(markerlessNote([1, 2, 3], { kind: "missing" }), RULE_WORKTREE_DELETED);
});

test("markerlessNote: stages [2] with kind binary gives the upper-only rule, not the binary rule", () => {
  assert.deepEqual(markerlessNote([2], { kind: "binary" }), RULE_UPPER_ONLY);
});

test("markerlessNote: stages [3] with kind link gives the lower-only rule, not the link rule", () => {
  assert.deepEqual(markerlessNote([3], { kind: "link" }), RULE_LOWER_ONLY);
});

test("markerlessNote: stages [1, 2] with kind text gives the upper-changed rule", () => {
  assert.deepEqual(markerlessNote([1, 2], { kind: "text" }), RULE_UPPER_CHANGED);
});

test("markerlessNote: stages [2, 1] with kind link gives the upper-changed rule, in any order", () => {
  assert.deepEqual(markerlessNote([2, 1], { kind: "link" }), RULE_UPPER_CHANGED);
});

test("markerlessNote: stages [1, 3] with kind binary gives the lower-changed rule", () => {
  assert.deepEqual(markerlessNote([1, 3], { kind: "binary" }), RULE_LOWER_CHANGED);
});

test("markerlessNote: stages [3, 1] with kind text gives the lower-changed rule, in any order", () => {
  assert.deepEqual(markerlessNote([3, 1], { kind: "text" }), RULE_LOWER_CHANGED);
});

test("markerlessNote: stages [1, 2, 3] with kind link gives the link rule", () => {
  assert.deepEqual(markerlessNote([1, 2, 3], { kind: "link" }), RULE_LINK);
});

test("markerlessNote: stages [1, 2, 3] with kind binary gives the binary rule", () => {
  assert.deepEqual(markerlessNote([1, 2, 3], { kind: "binary" }), RULE_BINARY);
});

test("markerlessNote: stages [1, 2, 3] with kind text gives the text rule", () => {
  assert.deepEqual(markerlessNote([1, 2, 3], { kind: "text" }), RULE_TEXT);
});

test("markerlessNote: stages [2, 3] with kind binary falls through to the binary rule", () => {
  assert.deepEqual(markerlessNote([2, 3], { kind: "binary" }), RULE_BINARY);
});

test("markerlessNote: stages [3, 2] with kind text falls through to the text rule, in any order", () => {
  assert.deepEqual(markerlessNote([3, 2], { kind: "text" }), RULE_TEXT);
});
