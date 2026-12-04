import { execFileSync } from "node:child_process";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import type { FileChange } from "./diff.ts";

export const git = (repo: string, args: string[], opts: { env?: NodeJS.ProcessEnv; input?: string } = {}) =>
  execFileSync("git", ["-C", repo, ...args], { encoding: "utf8", maxBuffer: 1 << 28, stdio: "pipe", ...opts }).trim();

export const stateDir = (repo: string) => join(git(repo, ["rev-parse", "--absolute-git-dir"]), "sarhad");

/** Commit of the working tree as it is, tracked and untracked (not ignored), without touching HEAD, index or stash. */
export function snapshotCommit(repo: string): string {
  const tmp = mkdtempSync(join(tmpdir(), "swarm-idx-"));
  try {
    const env = { ...process.env, GIT_INDEX_FILE: join(tmp, "index") };
    git(repo, ["read-tree", "HEAD"], { env });
    git(repo, ["add", "-A", "--", ".", ":!.scopes"], { env });
    const tree = git(repo, ["write-tree"], { env });
    if (tree === git(repo, ["rev-parse", "HEAD^{tree}"])) return git(repo, ["rev-parse", "HEAD"]);
    return git(repo, ["commit-tree", tree, "-p", "HEAD", "-m", "sarhad base snapshot"]);
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}

const ignored = (p: string) => p.startsWith(".scopes/");

/** Every file that differs between base and the working tree, untracked files included. */
export function fileChanges(repo: string, base: string): FileChange[] {
  function show(file: string): string {
    return execFileSync("git", ["-C", repo, "show", `${base}:${file}`], { encoding: "utf8", maxBuffer: 1 << 28, stdio: "pipe" });
  }
  function disk(file: string): string {
    return readFileSync(join(repo, file), "utf8");
  }
  // Diff a throwaway index holding the whole working tree, so untracked files and renames show up.
  const tmp = mkdtempSync(join(tmpdir(), "swarm-idx-"));
  try {
    const env = { ...process.env, GIT_INDEX_FILE: join(tmp, "index") };
    git(repo, ["read-tree", base], { env });
    git(repo, ["add", "-A", "--", ".", ":!.scopes"], { env });
    // -z: paths are NUL-terminated and unquoted (git quotes non-ASCII names otherwise); a rename has two.
    const fields = git(repo, ["diff", "--cached", "--name-status", "-z", "-M", base], { env }).split("\0").filter(Boolean);
    const entries: string[][] = [];
    for (let i = 0; i < fields.length; ) {
      const status = fields[i++];
      entries.push([status, ...fields.slice(i, (i += status.startsWith("R") ? 2 : 1))]);
    }
    return entries.flatMap(([status, a, b]): FileChange[] => {
      if (ignored(b ?? a)) return [];
      switch (status[0]) {
        case "A": return [{ file: a, before: null, after: disk(a) }];
        case "D": return [{ file: a, before: show(a), after: null }];
        case "R": return [{ file: b, oldFile: a, before: show(a), after: disk(b) }];
        default: return [{ file: a, before: show(a), after: disk(a) }];
      }
    });
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}
