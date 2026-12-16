// Which side of a conflict block is which, in words, for the operation git has in progress.

export type ConflictOperation = "rebase" | "merge" | "cherry-pick" | "revert" | "am" | "unknown";

/** A commit as a chunk names it. `refs` are the short names of the branches and tags that point at it, branches first. */
export interface CommitInfo {
  sha: string;
  subject: string;
  refs: string[];
  /** What `refs[0]` names; a branch when left out. */
  refKind?: "branch" | "tag";
}

/** What the git dir says is in progress. */
export interface ConflictState {
  operation: ConflictOperation;
  /** HEAD's commit; absent before the first commit. */
  head?: CommitInfo;
  /** The commit being applied: REBASE_HEAD, MERGE_HEAD, CHERRY_PICK_HEAD or REVERT_HEAD. */
  other?: CommitInfo;
  /** rebase: the commit being rebased onto. */
  onto?: CommitInfo;
  /** rebase: MERGE_HEAD, when the rebase is re-doing a merge commit (`rebase --rebase-merges`). */
  merging?: CommitInfo;
  /** rebase: the branch being rebased; otherwise the checked-out branch. Absent when detached. */
  branch?: string;
}

/** The sentences a chunk states about its blocks' sides. */
export interface Sides {
  operation: ConflictOperation;
  intro: string;
  upper: string;
  lower: string;
  base: string;
}

/**
 * Names each side of every conflict block for the operation in progress. Each operation gives a fixed sentence shape;
 * a missing commit or branch falls back to a generic phrase, and subjects and ref names are used as given.
 */
export function describeSides(state: ConflictState): Sides {
  switch (state.operation) {
    case "rebase":
      return describeRebase(state);
    case "merge":
      return describeMerge(state);
    case "cherry-pick":
      return describeCherryPick(state);
    case "revert":
      return describeRevert(state);
    case "am":
      return describeAm(state);
    case "unknown":
      return describeUnknown(state);
    default:
      return isNever(state.operation);
  }
}

/** The text a chunk shows under its instructions: four lines joined by "\n", with no trailing newline. */
export function sidesText(sides: Sides): string {
  return [
    sides.intro,
    `Upper side (after \`<<<<<<<\`): ${sides.upper}.`,
    `Lower side (before \`>>>>>>>\`): ${sides.lower}.`,
    `Base (under each block): ${sides.base}.`,
  ].join("\n");
}

/** How an unmerged path without conflict markers sits in the working tree. */
export type MarkerlessKind = "missing" | "link" | "binary" | "text";

export interface MarkerlessOptions {
  kind: MarkerlessKind;
}

/**
 * What to do with an unmerged path that has no conflict markers, given its index stages (1 base, 2 upper, 3 lower).
 * The first matching rule wins. Stage lists outside 1-3 or with repeats match no stage rule and fall to the kind rule.
 */
export function markerlessNote(stages: number[], options: MarkerlessOptions): string {
  const sorted = [...stages].sort((first, second) => first - second);
  if (isStages(sorted, { expected: [1] })) return RULE_BOTH_RENAMED;
  if (options.kind === "missing") return RULE_WORKTREE_DELETED;
  if (isStages(sorted, { expected: [2] })) return RULE_UPPER_ONLY;
  if (isStages(sorted, { expected: [3] })) return RULE_LOWER_ONLY;
  if (isStages(sorted, { expected: [1, 2] })) return RULE_UPPER_CHANGED;
  if (isStages(sorted, { expected: [1, 3] })) return RULE_LOWER_CHANGED;
  switch (options.kind) {
    case "link":
      return RULE_LINK;
    case "binary":
      return RULE_BINARY;
    case "text":
      return RULE_TEXT;
    default:
      return isNever(options.kind);
  }
}

const BASE_TEXT = "the text both sides started from";
const REVERTED_COMMIT_TEXT = "the reverted commit";
const UNKNOWN_INTRO =
  "Git records no rebase, merge, cherry-pick or revert in progress, so the lower side is unnamed (git merge --squash, cherry-pick -n, stash apply and checkout --merge leave conflicts like this).";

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

function describeRebase(state: ConflictState): Sides {
  const { onto } = state;
  const ontoClause = onto ? ` onto ${namedText(onto)}` : "";
  return {
    operation: "rebase",
    intro: `Git is rebasing ${branchText(state)}${ontoClause}.`,
    upper: rebaseUpperText(state),
    lower: rebaseLowerText(state),
    base: BASE_TEXT,
  };
}

function rebaseUpperText(state: ConflictState): string {
  const { head, onto } = state;
  if (!onto) return `the new base, at ${headText(state)}`;
  const replayed = head !== undefined && head.sha !== onto.sha;
  const replayedClause = replayed ? ", with the commits this rebase already replayed" : "";
  return `${namedText(onto)}, the ${kindText(onto)} being rebased onto, at ${headText(state)}${replayedClause}`;
}

function rebaseLowerText(state: ConflictState): string {
  const { other, merging } = state;
  if (merging) {
    const otherClause = other ? ` ${commitText(other)}` : "";
    return `${namedText(merging)}, merged in again by your merge commit${otherClause}`;
  }
  if (!other) return "your commit, being replayed onto it";
  const branchClause = state.branch === undefined ? "" : ` from ${state.branch}`;
  return `your commit ${commitText(other)}${branchClause}, being replayed onto it`;
}

function describeMerge(state: ConflictState): Sides {
  const { other } = state;
  const source = other ? namedText(other) : "another branch";
  return {
    operation: "merge",
    intro: `Git is merging ${source} into ${branchText(state)}.`,
    upper: checkedOutText(state),
    lower: other ? `${namedText(other)}, being merged in, at ${commitText(other)}` : "the branch being merged in",
    base: BASE_TEXT,
  };
}

function describeCherryPick(state: ConflictState): Sides {
  const { other } = state;
  const picked = other ? commitText(other) : "a commit";
  return {
    operation: "cherry-pick",
    intro: `Git is cherry-picking ${picked} onto ${branchText(state)}.`,
    upper: checkedOutText(state),
    lower: other ? `the commit being cherry-picked, ${commitText(other)}` : "the commit being cherry-picked",
    base: BASE_TEXT,
  };
}

function describeRevert(state: ConflictState): Sides {
  const { other } = state;
  const reverted = other ? commitText(other) : "a commit";
  const sha = other ? sha7(other) : REVERTED_COMMIT_TEXT;
  return {
    operation: "revert",
    intro: `Git is reverting ${reverted} on ${branchText(state)}.`,
    upper: checkedOutText(state),
    lower: `the code as it was before ${sha}, which the revert brings back`,
    base: `the code as ${sha} left it`,
  };
}

function describeAm(state: ConflictState): Sides {
  return {
    operation: "am",
    intro: `Git is applying a patch (git am) to ${branchText(state)}.`,
    upper: checkedOutText(state),
    lower: "the patch being applied",
    base: BASE_TEXT,
  };
}

function describeUnknown(state: ConflictState): Sides {
  return {
    operation: "unknown",
    intro: UNKNOWN_INTRO,
    upper: headText(state),
    lower: "the change git was applying",
    base: BASE_TEXT,
  };
}

function sha7(commit: CommitInfo): string {
  return commit.sha.slice(0, 7);
}

function commitText(commit: CommitInfo): string {
  return `${sha7(commit)} "${commit.subject}"`;
}

function namedText(commit: CommitInfo): string {
  const [firstRef] = commit.refs;
  return firstRef === undefined ? sha7(commit) : `${firstRef} (${sha7(commit)})`;
}

function kindText(commit: CommitInfo): string {
  if (commit.refs.length === 0) return "commit";
  return commit.refKind ?? "branch";
}

function headText(state: ConflictState): string {
  return state.head ? `HEAD ${commitText(state.head)}` : "HEAD, which has no commit yet";
}

function branchText(state: ConflictState): string {
  return state.branch ?? "a detached HEAD";
}

function currentText(state: ConflictState): string {
  return state.branch ?? "the detached HEAD";
}

function checkedOutText(state: ConflictState): string {
  return `${currentText(state)}, checked out, at ${headText(state)}`;
}

interface StagesMatchOptions {
  expected: number[];
}

function isStages(sorted: number[], options: StagesMatchOptions): boolean {
  const { expected } = options;
  return sorted.length === expected.length && expected.every((stage, index) => sorted[index] === stage);
}

function isNever(value: never): never {
  throw new Error(`Unhandled value: ${String(value)}`);
}
