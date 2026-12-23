import { type CommitInfo, type ConflictOperation, type ConflictState } from "./split/conflict/sides.ts";
import { existsSync, lstatSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { isUtf8 } from "node:buffer";
import { execFileSync, spawnSync, type SpawnSyncReturns } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import type { FileChange } from "./diff.ts";
import { tookRef } from "./taken-ref.ts";

export const git = (repo: string, args: string[], opts: { env?: NodeJS.ProcessEnv; input?: string } = {}) =>
  execFileSync("git", ["-C", repo, ...args], { encoding: "utf8", maxBuffer: 1 << 28, stdio: "pipe", ...opts }).trim();

interface NulOutputOptions {
  args: string[];
  env?: NodeJS.ProcessEnv;
  input: string;
}

/** A git command's NUL-separated fields, untrimmed: trimming would drop the leading space of a path such as " a.txt". */
export function gitFields(repo: string, options: NulOutputOptions): string[] {
  const { args, env, input } = options;
  return execFileSync("git", ["-C", repo, ...args], { encoding: "utf8", maxBuffer: 1 << 28, stdio: "pipe", env, input }).split("\0");
}

export const stateDir = (repo: string) => join(git(repo, ["rev-parse", "--absolute-git-dir"]), "sarhad");

export const SNAPSHOT_MESSAGE = "sarhad base snapshot";

/**
 * Stages the whole working tree into the index env points at, keeping .scopes/ as `base` has it.
 * A ":!.scopes" pathspec would fail when .scopes/ is git-ignored, as the swarm setup does.
 */
interface StageOptions {
  env: NodeJS.ProcessEnv;
  base: string;
}

function stageTree(repo: string, options: StageOptions): void {
  const { env } = options;
  // core.safecrlf=true would refuse a file whose line ends git converts; nothing is written back here.
  const add = ["-c", "core.safecrlf=false", "--literal-pathspecs", "add"];
  const top = git(repo, ["rev-parse", "--show-toplevel"]);
  git(top, [...add, "-A", "--", "."], { env });
  const forced = [...trackedIgnored(top), ...checkedOutSubmodules(top)];
  if (forced.length > 0) git(top, [...add, "-f", "--pathspec-from-file=-", "--pathspec-file-nul"], { env, input: forced.join("\0") });
  git(repo, ["reset", "-q", options.base, "--", ":/.scopes"], { env });
}

/** Whether the path names anything, a dangling symlink included; no when a folder above it is gone or is a file now. */
function isOnDisk(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}

/** The files the repo's own index tracks although an ignore rule matches them (`git add -f`): `git add -A` skips those on a fresh index. */
function trackedIgnored(top: string): string[] {
  const listed = gitFields(top, { args: ["ls-files", "-z", "--cached", "--ignored", "--exclude-standard"], input: "" });
  return listed.filter((file) => file !== "" && isOnDisk(join(top, file)));
}

/** The submodules with a checkout: newer gits leave one with `ignore = all` out of `git add -A`, and take it only when it is named with -f. */
function checkedOutSubmodules(top: string): string[] {
  const entries = gitFields(top, { args: ["ls-files", "-z", "--stage"], input: "" });
  const links = entries.filter((entry) => entry.startsWith(SUBMODULE));
  const paths = links.map((entry) => entry.slice(entry.indexOf("\t") + 1));
  return paths.filter((path) => isOnDisk(join(top, path, ".git")));
}

/** Commit of the working tree as it is, tracked and untracked (not ignored), without touching HEAD, index or stash. */
export function snapshotCommit(repo: string): string {
  const tmp = mkdtempSync(join(tmpdir(), "swarm-idx-"));
  try {
    const env = { ...process.env, GIT_INDEX_FILE: join(tmp, "index") };
    git(repo, ["read-tree", "HEAD"], { env });
    stageTree(repo, { env, base: "HEAD" });
    const tree = git(repo, ["write-tree"], { env });
    if (tree === git(repo, ["rev-parse", "HEAD^{tree}"])) return git(repo, ["rev-parse", "HEAD"]);
    // Fixed dates and identity: the same tree on the same HEAD always gets the same sha, whoever runs start, so a repeated start keeps its base.
    const pinned = {
      ...process.env,
      GIT_AUTHOR_NAME: "sarhad", GIT_AUTHOR_EMAIL: "sarhad@localhost", GIT_AUTHOR_DATE: "@0 +0000",
      GIT_COMMITTER_NAME: "sarhad", GIT_COMMITTER_EMAIL: "sarhad@localhost", GIT_COMMITTER_DATE: "@0 +0000",
    };
    return git(repo, ["commit-tree", tree, "-p", "HEAD", "-m", SNAPSHOT_MESSAGE], { env: pinned });
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}

export const ignored = (p: string) => p.startsWith(".scopes/");

/** Every file that differs between base and the working tree, untracked files included. */
export function fileChanges(repo: string, base: string): FileChange[] {
  return changesOf(repo, { raw: diffWorkingTree(repo, { base, args: RAW_DIFF }) });
}

interface CommitChangesOptions {
  base: string;
  to: string;
}

/** Every file that differs between two commits, whatever the working tree holds. */
export function commitChanges(repo: string, options: CommitChangesOptions): FileChange[] {
  const args = ["diff", "--no-relative", "--ignore-submodules=none", ...RAW_DIFF, options.base, options.to];
  const fields = gitFields(repo, { args, input: "" });
  return changesOf(repo, { raw: fields.join("\0") });
}

const RAW_DIFF = ["--raw", "--no-abbrev", "-z", "-M"];

interface ChangesOfOptions {
  /** What `git diff` printed for RAW_DIFF. */
  raw: string;
}

function changesOf(repo: string, options: ChangesOfOptions): FileChange[] {
  const { raw } = options;
  const entries = rawEntries(raw).filter((entry) => !ignored(entry.b ?? entry.a));
  const sides = entries.flatMap(({ oldMode, oldSha, newMode, newSha }): BlobRef[] => [{ mode: oldMode, sha: oldSha }, { mode: newMode, sha: newSha }]);
  // Both sides as git stores them: the text on disk has other line ends under core.autocrlf, or a filter's output.
  const blobs = blobTexts(repo, { blobs: sides.filter((side) => side.mode !== ABSENT && side.mode !== SUBMODULE) });
  // A submodule is a commit, not a file: git shows it as the commit it points at.
  function textOf(side: BlobRef): string { return side.mode === SUBMODULE ? `Subproject commit ${side.sha}\n` : blobs.get(side.sha) ?? ""; }
  return entries.map((entry): FileChange => {
    const { status, oldMode, newMode, a, b } = entry;
    const before = textOf({ mode: oldMode, sha: entry.oldSha });
    const after = textOf({ mode: newMode, sha: entry.newSha });
    switch (status[0]) {
      case "A": return { file: a, before: null, after };
      case "D": return { file: a, before, after: null };
      case "R": return { file: b ?? a, oldFile: a, before, after };
      default: return { file: a, before, after, ...(oldMode === newMode ? {} : { modeChanged: true }) };
    }
  });
}

/** One side of a changed path, as `git diff --raw` names it. */
interface BlobRef {
  mode: string;
  sha: string;
}

interface BlobTextsOptions {
  blobs: BlobRef[];
}

/** The blobs' texts by sha, read by one git process. Bytes that are no UTF-8 read as latin1, so two such files never look the same. */
function blobTexts(repo: string, options: BlobTextsOptions): Map<string, string> {
  const shas = [...new Set(options.blobs.map((blob) => blob.sha))];
  const texts = new Map<string, string>();
  if (shas.length === 0) return texts;
  const output = execFileSync("git", ["-C", repo, "cat-file", "--batch"], { input: shas.join("\n"), maxBuffer: Infinity, stdio: "pipe" });
  // Each answer is `<sha> blob <size>\n`, the bytes, then a newline.
  let at = 0;
  for (const sha of shas) {
    const lineEnd = output.indexOf("\n", at);
    const header = output.toString("utf8", at, lineEnd);
    const size = Number(header.split(" ")[2]);
    if (!Number.isInteger(size)) throw new Error(`git cannot read an object: ${header}`);
    const bytes = output.subarray(lineEnd + 1, lineEnd + 1 + size);
    texts.set(sha, bytes.toString(isUtf8(bytes) ? "utf8" : "latin1"));
    at = lineEnd + 1 + size + 1;
  }
  return texts;
}

const ABSENT = "000000"; // the mode of a path one side does not hold

const SUBMODULE = "160000";

interface RawEntry { status: string; oldMode: string; newMode: string; oldSha: string; newSha: string; a: string; b?: string }

/** `--raw -z` entries: modes, shas and a status, then one path, or two for a rename or copy. Paths come unquoted, as stored. */
function rawEntries(text: string): RawEntry[] {
  const fields = text.split("\0");
  const entries: RawEntry[] = [];
  for (let index = 0; index < fields.length - 1;) {
    const [oldMode, newMode, oldSha, newSha, status] = fields[index].slice(1).split(" ");
    const paired = status.startsWith("R") || status.startsWith("C");
    entries.push({ status, oldMode, newMode, oldSha, newSha, a: fields[index + 1], ...(paired ? { b: fields[index + 2] } : {}) });
    index += paired ? 3 : 2;
  }
  return entries;
}

/** `git diff` of base against a throwaway index holding the whole working tree, so untracked files and renames show up, and a submodule whatever its `ignore` setting. */
function diffWorkingTree(repo: string, options: { base: string; args: string[]; config?: string[] }): string {
  const { base, args, config = [] } = options;
  const tmp = mkdtempSync(join(tmpdir(), "swarm-idx-"));
  try {
    const env = { ...process.env, GIT_INDEX_FILE: join(tmp, "index") };
    git(repo, ["read-tree", base], { env });
    stageTree(repo, { env, base });
    // Untrimmed: a patch can end in blank context lines, and a name in a space.
    return execFileSync("git", ["-C", repo, ...config, "diff", "--cached", "--no-relative", "--ignore-submodules=none", ...args, base], { encoding: "utf8", maxBuffer: 1 << 28, stdio: "pipe", env });
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}

/** The unified diff (three lines of context) from base to the working tree, untracked files included, with a/ and b/ prefixes whatever diff.noprefix or diff.mnemonicPrefix say. */
export function workingPatch(repo: string, base: string): string {
  const args = ["--no-color", "--no-ext-diff", "--no-textconv", "--src-prefix=a/", "--dst-prefix=b/", "-M", "-U3"];
  return diffWorkingTree(repo, { base, args, config: ["-c", "core.quotePath=off"] });
}

interface IsAncestorOptions {
  older: string;
  newer: string;
}

export interface BranchOnlyPathsOptions {
  base: string;
  onto: string;
  /** The checked-out ref, refs/heads/<branch>, or "HEAD" when detached. */
  head: string;
  /** The <onto> as the user typed it, so a branch name can be matched. */
  ontoName: string;
}

/**
 * Repo-root paths of commits in base..onto that the upstream of onto does not hold; with no upstream, none are held.
 * Never the current branch or its own upstream. A rename lists old and new paths, a merge the files it changed by hand:
 * those that differ from every parent.
 */
export function branchOnlyPaths(repo: string, options: BranchOnlyPathsOptions): string[] {
  const held = holderOf(repo, options);
  const others = held === undefined ? [] : [held];
  // log.showSignature prints among the paths, and diff.relative would keep to the folder `repo` names.
  const out = git(repo, ["log", "--no-show-signature", "--format=", "--name-only", "-z", "--no-renames", "--no-relative", "-c", `${options.base}..${options.onto}`, "--not", ...others]);
  return [...new Set(out.split("\0").filter((path) => path !== ""))];
}

/** The upstream of `ontoName`, whose commits are not the branch's own; undefined when it has none, or it is the current branch or its upstream. */
function holderOf(repo: string, options: Pick<BranchOnlyPathsOptions, "head" | "ontoName">): string | undefined {
  const own = attempt(git, { repo, args: ["rev-parse", "--symbolic-full-name", "@{u}"] })?.trim();
  const held = attempt(git, { repo, args: ["rev-parse", "--symbolic-full-name", `${options.ontoName}@{u}`] })?.trim() ?? "";
  return held === "" || held === options.head || held === own ? undefined : held;
}

/** The commit the branch's own work in base..onto is measured from: the newest one the upstream of `ontoName` gave it, or the base. */
export function ownWorkStart(repo: string, options: BranchOnlyPathsOptions): string {
  const { base, onto } = options;
  const held = holderOf(repo, options);
  const shared = held === undefined ? undefined : attempt(git, { repo, args: ["merge-base", held, onto] })?.trim();
  const isInBase = shared === undefined || isAncestor(repo, { older: shared, newer: base });
  return isInBase ? base : shared;
}

/** Whether a branch other than the current one and its upstream holds `onto`, so its commits came from there. */
export function isHeldElsewhere(repo: string, options: Pick<BranchOnlyPathsOptions, "head" | "onto">): boolean {
  const own = attempt(git, { repo, args: ["rev-parse", "--symbolic-full-name", "@{u}"] })?.trim();
  const holding = git(repo, ["for-each-ref", "--format=%(refname)", "--contains", options.onto, "refs/heads", "refs/remotes"]).split("\n");
  return holding.some((ref) => ref !== "" && ref !== options.head && ref !== own);
}

/** `git grep` in this repo alone: under submodule.recurse=true it refuses --untracked. */
export const GREP_ALONE = ["-c", "submodule.recurse=false", "grep"];

interface FilesMentioningOptions {
  name: string;
}

/** The files that hold `name` as a whole word, tracked or untracked, relative to `top`; none when git finds no match or fails. */
export function filesMentioning(top: string, options: FilesMentioningOptions): string[] {
  try {
    return gitFields(top, { args: [...GREP_ALONE, "--no-color", "-z", "-l", "-w", "--untracked", "-F", "-e", options.name], input: "" }).filter(Boolean);
  } catch {
    return [];
  }
}

/** git exits 1 when `older` is not an ancestor of `newer`; any failure reads as no. */
export function isAncestor(repo: string, options: IsAncestorOptions): boolean {
  try {
    git(repo, ["merge-base", "--is-ancestor", options.older, options.newer]);
    return true;
  } catch {
    return false;
  }
}

export type GitRun = (repo: string, args: string[]) => string; // throws when git exits non-zero
export interface UpstreamOptions { base: string; run?: GitRun }
export interface Upstream { ref: string; onto: string; count: number }

interface AttemptOptions { repo: string; args: string[] }

/** One git call; a failure reads as undefined, so it skips only the candidate it belongs to. */
function attempt(run: GitRun, options: AttemptOptions): string | undefined {
  try { return run(options.repo, options.args); } catch { return undefined; }
}

interface OwnBranchOptions { name: string | undefined; own: string | undefined }

/** True when a candidate's branch name is the current branch's; an unknown name or detached HEAD never matches. */
function isOwnBranch(options: OwnBranchOptions): boolean {
  return options.name !== undefined && options.name === options.own;
}

/**
 * The first candidate (upstream, origin's default branch, main, master) whose merge-base with HEAD lies past `base`.
 * A candidate named like the current branch is skipped, and so is one that already contains HEAD, unless the reflog shows the branch took it in: the hint would fold the branch's own commits into the base.
 */
export function upstreamOf(repo: string, options: UpstreamOptions): Upstream | undefined {
  const { base } = options;
  const run: GitRun = options.run ?? git;
  function tryGit(args: string[]): string | undefined {
    return attempt(run, { repo, args });
  }
  // Detached HEAD has no branch name, so no candidate is skipped for it.
  const own = attempt(run, { repo, args: ["symbolic-ref", "--short", "-q", "HEAD"] });
  const upstreamRef = attempt(run, { repo, args: ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{upstream}"] });
  const upstreamName = upstreamRef !== undefined && own !== undefined
    ? attempt(run, { repo, args: ["config", "--get", `branch.${own}.merge`] })?.replace(/^refs\/heads\//, "")
    : undefined;
  const originHead = attempt(run, { repo, args: ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"] });
  const candidates: { ref: string | undefined; name: string | undefined }[] = [
    { ref: upstreamRef, name: upstreamName },
    { ref: originHead, name: originHead?.replace(/^origin\//, "") },
    { ref: "main", name: "main" },
    { ref: "master", name: "master" },
  ];
  for (const { ref, name } of candidates) {
    if (ref === undefined || isOwnBranch({ name, own })) continue;
    const commit = attempt(run, { repo, args: ["rev-parse", "--verify", "-q", `${ref}^{commit}`] });
    if (commit === undefined) continue;
    const mergeBase = attempt(run, { repo, args: ["merge-base", "HEAD", ref] });
    if (mergeBase === undefined || mergeBase === base) continue;
    if (attempt(run, { repo, args: ["merge-base", "--is-ancestor", base, mergeBase] }) === undefined) continue;
    // Exit 0 returns "": HEAD is an ancestor, so the ref already holds it. Fast-forwarded to the branch, or the branch to it?
    const holdsHead = attempt(run, { repo, args: ["merge-base", "--is-ancestor", "HEAD", ref] }) !== undefined;
    const wasTakenIn = holdsHead && own !== undefined && tookRef({ branch: own, base, ref, upstream: upstreamRef, run: tryGit });
    if (holdsHead && !wasTakenIn) continue;
    const count = attempt(run, { repo, args: ["rev-list", "--count", `${base}..${mergeBase}`] });
    if (count === undefined) continue;
    // When the ref has not moved past the merge-base, naming the ref is the clearer `rebase` target; otherwise name the commit.
    return { ref, onto: mergeBase === commit ? ref : mergeBase, count: Number(count) };
  }
  return undefined;
}

/** A git command's exit status and untrimmed output. */
export interface GitOutput {
  status: SpawnSyncReturns<string>["status"];
  stdout: string;
}

interface GitRunOptions {
  args: string[];
  env: NodeJS.ProcessEnv;
}

/** The reads, folders and git runs that reading git's conflict state takes. */
export interface ConflictIo {
  /** A file's text; undefined when there is none. */
  read: (path: string) => string | undefined;
  /** A new empty folder. */
  makeFolder: () => string;
  removeFolder: (folder: string) => void;
  /** Runs git with `args` whatever its exit status. */
  run: (options: GitRunOptions) => GitOutput;
}

export const unsafeConflictIo: ConflictIo = {
  read: (path) => (existsSync(path) ? readFileSync(path, "utf8") : undefined),
  makeFolder: () => mkdtempSync(join(tmpdir(), "sarhad-conflict-")),
  removeFolder: (folder) => rmSync(folder, { recursive: true, force: true }),
  run: (options) => spawnSync("git", options.args, { encoding: "utf8", env: options.env, maxBuffer: 1 << 28 }),
};

interface CommitInfoOptions {
  rev: string;
}

/** A commit, by any rev git reads, with its subject and the branches and tags that point at it; undefined when the rev names none. */
function commitInfo(repo: string, options: CommitInfoOptions): CommitInfo | undefined {
  let line: string;
  try {
    line = git(repo, ["log", "-1", "--format=%H%x00%s", `${options.rev}^{commit}`, "--"]);
  } catch {
    return undefined;
  }
  const [sha, subject = ""] = line.split("\0");
  // Branches sort before remotes and tags, so a local name is the one a chunk shows first.
  const listed = git(repo, ["for-each-ref", "--points-at", sha, "--format=%(refname)", "refs/heads", "refs/remotes", "refs/tags"]);
  const full = listed.split("\n").filter((ref) => ref !== "" && !ref.endsWith("/HEAD"));
  const refs = full.map((ref) => ref.replace(/^refs\/(heads|remotes|tags)\//, ""));
  const info: CommitInfo = { sha, subject, refs };
  if (full[0]?.startsWith("refs/tags/")) info.refKind = "tag";
  return info;
}

interface GitDirTextOptions {
  name: string;
  files: ConflictIo;
}

/** The text of a file in the git dir (`--git-path`, so a linked worktree reads its own), trimmed; undefined when absent. */
function gitDirText(repo: string, options: GitDirTextOptions): string | undefined {
  const path = git(repo, ["rev-parse", "--path-format=absolute", "--git-path", options.name]);
  return options.files.read(path)?.trim();
}

/** `refs/heads/feature` as `feature`; git writes `detached HEAD` for a rebase that did not start on a branch. */
function branchOfHeadName(headName: string | undefined): string | undefined {
  if (headName === undefined || !headName.startsWith("refs/heads/")) return undefined;
  return headName.slice("refs/heads/".length);
}

/** The checked-out branch's short name; undefined when HEAD is detached. */
function currentBranch(repo: string): string | undefined {
  try {
    return git(repo, ["symbolic-ref", "-q", "--short", "HEAD"]) || undefined;
  } catch {
    return undefined;
  }
}

interface ConflictStateOptions {
  io?: ConflictIo;
}

/**
 * The operation git has in progress, read from the git dir: `git am` (rebase-apply/applying), then a cherry-pick, a
 * revert, a rebase (rebase-merge or rebase-apply), a merge.
 */
export function conflictState(repo: string, options: ConflictStateOptions = {}): ConflictState {
  const files = options.io ?? unsafeConflictIo;
  const state: ConflictState = { operation: "unknown" };
  const head = commitInfo(repo, { rev: "HEAD" });
  if (head) state.head = head;
  const branch = currentBranch(repo);
  if (branch) state.branch = branch;
  if (gitDirText(repo, { name: "rebase-apply/applying", files }) !== undefined) return { ...state, operation: "am" };
  // A rebase stopped at `break` or `edit` leaves its folder while the user runs a cherry-pick or revert, so those come first.
  const picks: [string, ConflictOperation][] = [["CHERRY_PICK_HEAD", "cherry-pick"], ["REVERT_HEAD", "revert"]];
  for (const [name, operation] of picks) {
    const other = commitInfo(repo, { rev: name });
    if (other) return { ...state, operation, other };
  }
  const merged = commitInfo(repo, { rev: "MERGE_HEAD" });
  const replaying = commitInfo(repo, { rev: "REBASE_HEAD" });
  // A merge with no commit being replayed is one the user started while a rebase stopped (`break`, `edit`).
  const ownMerge = merged !== undefined && replaying === undefined;
  if (ownMerge) return { ...state, operation: "merge", other: merged };
  const rebaseDir = ["rebase-merge", "rebase-apply"].find((dir) => gitDirText(repo, { name: `${dir}/head-name`, files }) !== undefined);
  if (rebaseDir !== undefined) return rebaseState(repo, { state, rebaseDir, files });
  return merged ? { ...state, operation: "merge", other: merged } : state;
}

interface RebaseStateOptions {
  state: ConflictState;
  rebaseDir: string;
  files: ConflictIo;
}

function rebaseState(repo: string, options: RebaseStateOptions): ConflictState {
  const { rebaseDir, files } = options;
  const state: ConflictState = { ...options.state, operation: "rebase" };
  // The branch is the one being rebased, as the rebase recorded it: HEAD is detached while it runs.
  const branch = branchOfHeadName(gitDirText(repo, { name: `${rebaseDir}/head-name`, files }));
  if (branch) state.branch = branch;
  else delete state.branch;
  const ontoSha = gitDirText(repo, { name: `${rebaseDir}/onto`, files });
  const onto = ontoSha ? commitInfo(repo, { rev: ontoSha }) : undefined;
  if (onto) state.onto = onto;
  const other = commitInfo(repo, { rev: "REBASE_HEAD" });
  if (other) state.other = other;
  // `--rebase-merges` re-doing a merge commit merges its other parent in again.
  const merging = commitInfo(repo, { rev: "MERGE_HEAD" });
  if (merging) state.merging = merging;
  return state;
}

/** One index entry of an unmerged path. */
export interface StageEntry {
  stage: number;
  mode: string;
  sha: string;
}

interface Zdiff3ConflictOptions {
  file: string;
  entries: StageEntry[];
  io?: ConflictIo;
}

/** Fixed identity and dates for the throwaway commits, so no user config is needed. */
const SCRATCH_IDENTITY = {
  GIT_AUTHOR_NAME: "sarhad", GIT_AUTHOR_EMAIL: "sarhad@localhost", GIT_AUTHOR_DATE: "@0 +0000",
  GIT_COMMITTER_NAME: "sarhad", GIT_COMMITTER_EMAIL: "sarhad@localhost", GIT_COMMITTER_DATE: "@0 +0000",
};

interface StageCommitOptions {
  env: NodeJS.ProcessEnv;
  file: string;
  entry: StageEntry;
  parent?: string;
}

/** A throwaway commit whose tree holds `file` alone, as one index stage has it. */
function stageCommit(repo: string, options: StageCommitOptions): string {
  const { env, file, entry, parent } = options;
  git(repo, ["read-tree", "--empty"], { env });
  git(repo, ["update-index", "--add", "--cacheinfo", entry.mode, entry.sha, file], { env });
  const tree = git(repo, ["write-tree"], { env });
  const parents = parent ? ["-p", parent] : [];
  return git(repo, ["commit-tree", tree, ...parents, "-m", "stage"], { env });
}

interface MergedStagesOptions {
  env: NodeJS.ProcessEnv;
  file: string;
  stages: [StageEntry, StageEntry, StageEntry];
  io: ConflictIo;
}

function mergedStages(repo: string, options: MergedStagesOptions): string | undefined {
  const { env, file, io } = options;
  const [base, ours, theirs] = options.stages;
  const root = stageCommit(repo, { env, file, entry: base });
  const upper = stageCommit(repo, { env, file, entry: ours, parent: root });
  const lower = stageCommit(repo, { env, file, entry: theirs, parent: root });
  const merged = io.run({ args: ["-C", repo, "-c", "merge.conflictStyle=zdiff3", "merge-tree", "--write-tree", upper, lower], env });
  const [tree] = merged.stdout.split("\n");
  // merge-tree exits 1 when the merge conflicts, the case wanted; its first line is the merged tree either way.
  const conflicted = merged.status === 1 && /^[0-9a-f]+$/.test(tree);
  if (!conflicted) return undefined;
  // --filters writes the text as a checkout does (line ends, smudge filters), so it compares with the working file.
  const blob = io.run({ args: ["-C", repo, "cat-file", "--filters", `${tree}:${file}`], env });
  return blob.status === 0 ? blob.stdout : undefined;
}

/**
 * The unmerged `file` merged again from its three index stages by `git merge-tree` (the merge git's own commands
 * run, with its diff algorithm), in zdiff3 style, so each block holds its base. The throwaway commits go to a scratch
 * object folder, so the repository gains no objects. Undefined without all three stages, or when git cannot (before 2.38).
 */
export function zdiff3Conflict(repo: string, options: Zdiff3ConflictOptions): string | undefined {
  const { file, entries } = options;
  const io = options.io ?? unsafeConflictIo;
  const [base, ours, theirs] = [1, 2, 3].map((stage) => entries.find((entry) => entry.stage === stage));
  const allThree = base && ours && theirs;
  if (!allThree) return undefined;
  const objects = git(repo, ["rev-parse", "--path-format=absolute", "--git-path", "objects"]);
  const folder = io.makeFolder();
  // The variable is a list split on ":", so the path goes in quoted, as git reads a C-quoted entry.
  const escaped = objects.replaceAll("\\", "\\\\").replaceAll('"', '\\"');
  const alternate = `"${escaped}"`;
  const env = { ...process.env, ...SCRATCH_IDENTITY, GIT_OBJECT_DIRECTORY: folder, GIT_ALTERNATE_OBJECT_DIRECTORIES: alternate, GIT_INDEX_FILE: join(folder, "index") };
  try {
    return mergedStages(repo, { env, file, stages: [base, ours, theirs], io });
  } catch {
    // A git that cannot run a step (no merge-tree --write-tree before 2.38) leaves the base unknown, not the split failed.
    return undefined;
  } finally {
    io.removeFolder(folder);
  }
}
