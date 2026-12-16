import { lstatSync, mkdtempSync, readFileSync, readlinkSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import type { FileChange } from "./diff.ts";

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
  // ":/" is the top of the work tree: a bare "." would stage only the folder `repo` names. .scopes is read from the root.
  git(repo, ["add", "-A", "--", ":/"], { env: options.env });
  git(repo, ["reset", "-q", options.base, "--", ":/.scopes"], { env: options.env });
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
  const show = (p: string) => execFileSync("git", ["-C", repo, "show", `${base}:${p}`], { encoding: "utf8", maxBuffer: 1 << 28, stdio: "pipe" });
  // Paths are relative to the top of the work tree, which may sit above `repo` (a subdirectory); --no-relative keeps that under diff.relative=true.
  const top = git(repo, ["rev-parse", "--show-toplevel"]);
  function disk(file: string): string { return onDisk(join(top, file)); }
  return rawEntries(diffWorkingTree(repo, { base, args: ["--raw", "-z", "-M"] })).flatMap((entry): FileChange[] => {
    const { status, a, b } = entry;
    if (ignored(b ?? a)) return [];
    // A submodule is a commit, not a file: git shows it as the commit it points at.
    function before(file: string): string { return entry.oldMode === SUBMODULE ? `Subproject commit ${entry.oldSha}\n` : show(file); }
    function after(file: string): string { return entry.newMode === SUBMODULE ? `Subproject commit ${entry.newSha}\n` : disk(file); }
    switch (status[0]) {
      case "A": return [{ file: a, before: null, after: after(a) }];
      case "D": return [{ file: a, before: before(a), after: null }];
      case "R": return [{ file: b ?? a, oldFile: a, before: before(a), after: after(b ?? a) }];
      default: return [{ file: a, before: before(a), after: after(a) }];
    }
  });
}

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

/** A file's content as git stores it: a symlink is its target path. */
function onDisk(path: string): string {
  if (lstatSync(path).isSymbolicLink()) return readlinkSync(path, "utf8");
  return readFileSync(path, "utf8");
}

/** `git diff` of base against a throwaway index holding the whole working tree, so untracked files and renames show up. */
function diffWorkingTree(repo: string, options: { base: string; args: string[]; config?: string[] }): string {
  const { base, args, config = [] } = options;
  const tmp = mkdtempSync(join(tmpdir(), "swarm-idx-"));
  try {
    const env = { ...process.env, GIT_INDEX_FILE: join(tmp, "index") };
    git(repo, ["read-tree", base], { env });
    stageTree(repo, { env, base });
    // Untrimmed: a patch can end in blank context lines, and a name in a space.
    return execFileSync("git", ["-C", repo, ...config, "diff", "--cached", "--no-relative", ...args, base], { encoding: "utf8", maxBuffer: 1 << 28, stdio: "pipe", env });
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}

/** The unified diff (three lines of context) from base to the working tree, untracked files included, with a/ and b/ prefixes whatever diff.noprefix or diff.mnemonicPrefix say. */
export function workingPatch(repo: string, base: string): string {
  const args = ["--no-color", "--no-ext-diff", "--src-prefix=a/", "--dst-prefix=b/", "-M", "-U3"];
  return diffWorkingTree(repo, { base, args, config: ["-c", "core.quotePath=off"] });
}

interface IsAncestorOptions {
  older: string;
  newer: string;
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
 * A candidate named like the current branch is skipped: that ref holds the branch's own commits, so the hint would fold them into the base.
 */
export function upstreamOf(repo: string, options: UpstreamOptions): Upstream | undefined {
  const { base } = options;
  const run: GitRun = options.run ?? git;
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
    const count = attempt(run, { repo, args: ["rev-list", "--count", `${base}..${mergeBase}`] });
    if (count === undefined) continue;
    // When the ref has not moved past the merge-base, naming the ref is the clearer `rebase` target; otherwise name the commit.
    return { ref, onto: mergeBase === commit ? ref : mergeBase, count: Number(count) };
  }
  return undefined;
}
