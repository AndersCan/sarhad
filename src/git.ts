import { execFileSync } from "node:child_process";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import type { FileChange } from "./diff.ts";

export const git = (repo: string, args: string[], opts: { env?: NodeJS.ProcessEnv; input?: string } = {}) =>
  execFileSync("git", ["-C", repo, ...args], { encoding: "utf8", maxBuffer: 1 << 28, stdio: "pipe", ...opts }).trim();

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
  git(repo, ["add", "-A", "--", "."], { env: options.env });
  git(repo, ["reset", "-q", options.base, "--", ".scopes"], { env: options.env });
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
  function disk(file: string): string { return readFileSync(join(top, file), "utf8"); }
  const lines = diffWorkingTree(repo, { base, args: ["--name-status", "-M"] }).split("\n").filter(Boolean);
  return lines.flatMap((l): FileChange[] => {
    const [st, a, b] = l.split("\t");
    if (ignored(b ?? a)) return [];
    if (st === "A") return [{ file: a, before: null, after: disk(a) }];
    if (st === "D") return [{ file: a, before: show(a), after: null }];
    if (st.startsWith("R")) return [{ file: b, oldFile: a, before: show(a), after: disk(b) }];
    return [{ file: a, before: show(a), after: disk(a) }];
  });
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
