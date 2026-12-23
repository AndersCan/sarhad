// The branch and main end on one commit in every case: only how the branch got there tells whose commits they are.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { tmpdir } from "node:os";
import { upstreamOf } from "./git.ts";

const ENV = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t", GIT_EDITOR: "true" };

/** Runs one git command line in `dir`; words are split on spaces. */
type Git = (command: string) => string;

interface Repo {
  dir: string;
  base: string;
  run: Git;
}

function gitIn(dir: string): Git {
  return (command) => {
    const result = spawnSync("git", command.split(" "), { cwd: dir, encoding: "utf8", env: ENV });
    assert.equal(result.status, 0, `git ${command}: ${result.stderr}`);
    return result.stdout.trim();
  };
}

/** A repo with one commit on main, checked out on a new branch feat. */
function repoOnFeat(): Repo {
  const dir = mkdtempSync(join(tmpdir(), "sarhad-taken-"));
  const run = gitIn(dir);
  run("init -q -b main");
  run("commit -q --allow-empty -m base");
  run("checkout -q -b feat");
  return { dir, base: run("rev-parse HEAD"), run };
}

interface CommitOptions {
  /** The file the commit writes. */
  file: string;
}

function commit(repo: Pick<Repo, "dir" | "run">, options: CommitOptions): void {
  writeFileSync(join(repo.dir, options.file), `${options.file}\n`);
  repo.run("add -A");
  repo.run(`commit -q -m ${options.file}`);
}

/** Commits on main while feat stays, and comes back to feat. */
function commitOnMain(repo: Repo): void {
  repo.run("checkout -q main");
  commit(repo, { file: "from-main" });
  repo.run("checkout -q feat");
}

/** Fast-forwards main to feat, and comes back to feat. */
function mergeIntoMain(repo: Repo): void {
  repo.run("checkout -q main");
  repo.run("merge -q --ff-only feat");
  repo.run("checkout -q feat");
}

const TAKES_MAIN: Record<string, (repo: Repo) => void> = {
  "reset --hard main": (repo) => repo.run("reset -q --hard main"),
  "merge main": (repo) => repo.run("merge -q main"),
  "rebase main, with nothing to replay": (repo) => repo.run("rebase -q main"),
  "a commit of its own dropped by reset --hard main": (repo) => {
    commit(repo, { file: "dropped" });
    repo.run("reset -q --hard main");
  },
};

for (const [name, take] of Object.entries(TAKES_MAIN)) {
  test(`main's commit taken in by ${name}: the hint names main`, () => {
    const repo = repoOnFeat();
    commitOnMain(repo);
    take(repo);
    assert.equal(repo.run("rev-parse HEAD"), repo.run("rev-parse main"));
    assert.deepEqual(upstreamOf(repo.dir, { base: repo.base }), { ref: "main", onto: "main", count: 1 });
  });
}

test("main moved on after the branch took it in: the hint names the commit the branch holds", () => {
  const repo = repoOnFeat();
  commitOnMain(repo);
  repo.run("merge -q main");
  repo.run("checkout -q main");
  commit(repo, { file: "later" });
  repo.run("checkout -q feat");
  assert.deepEqual(upstreamOf(repo.dir, { base: repo.base }), { ref: "main", onto: repo.run("rev-parse feat"), count: 1 });
});

for (const command of ["pull -q", "pull -q origin main", "pull -q --rebase origin main"]) {
  test(`origin/main taken in by ${command}: the hint names origin/main`, () => {
    const origin = repoOnFeat();
    const dir = mkdtempSync(join(tmpdir(), "sarhad-taken-clone-"));
    origin.run(`clone -q ${origin.dir} ${dir}`);
    const run = gitIn(dir);
    run("checkout -q -b work origin/main");
    commitOnMain(origin);
    run(command);
    assert.deepEqual(upstreamOf(dir, { base: origin.base }), { ref: "origin/main", onto: "origin/main", count: 1 });
  });
}

const OWN_COMMITS: Record<string, (repo: Repo) => void> = {
  "a commit": (repo) => commit(repo, { file: "own" }),
  "an amended commit": (repo) => {
    commit(repo, { file: "own" });
    repo.run("commit -q --amend -m amended");
  },
  "a commit replayed onto main by rebase": (repo) => {
    commit(repo, { file: "own" });
    commitOnMain(repo);
    repo.run("rebase -q main");
  },
  "a commit on top of what it took from main": (repo) => {
    commitOnMain(repo);
    repo.run("merge -q main");
    commit(repo, { file: "own" });
  },
  "commits taken from another branch": (repo) => {
    repo.run("checkout -q -b helper");
    commit(repo, { file: "own" });
    repo.run("checkout -q feat");
    repo.run("merge -q helper");
  },
};

for (const [name, work] of Object.entries(OWN_COMMITS)) {
  test(`main fast-forwarded to the branch, which holds ${name}: no hint`, () => {
    const repo = repoOnFeat();
    work(repo);
    mergeIntoMain(repo);
    assert.equal(upstreamOf(repo.dir, { base: repo.base }), undefined);
  });
}

test("own commits in main, then reset to main: still no hint", () => {
  const repo = repoOnFeat();
  commit(repo, { file: "own" });
  mergeIntoMain(repo);
  repo.run("reset -q --hard main");
  assert.equal(upstreamOf(repo.dir, { base: repo.base }), undefined);
});

test("own commits made on main before the first checkout, then taken in: the hint names main", () => {
  const dir = mkdtempSync(join(tmpdir(), "sarhad-taken-"));
  const run = gitIn(dir);
  run("init -q -b main");
  run("commit -q --allow-empty -m base");
  const base = run("rev-parse HEAD");
  run("branch feat");
  commit({ dir, run }, { file: "one" });
  run("checkout -q feat");
  run("reset -q --hard main");
  assert.deepEqual(upstreamOf(dir, { base })?.ref, "main");
});

const MADE_HERE: Record<string, string> = { "another branch": "checkout -q -b side", "a detached HEAD": "checkout -q --detach" };

for (const [name, leave] of Object.entries(MADE_HERE)) {
  test(`main set to a commit made here on ${name}, then taken in by reset: no hint`, () => {
    const repo = repoOnFeat();
    repo.run(leave);
    commit(repo, { file: "own" });
    repo.run("branch -f main HEAD");
    repo.run("checkout -q feat");
    repo.run("reset -q --hard main");
    assert.equal(upstreamOf(repo.dir, { base: repo.base }), undefined);
  });
}

test("a branch in a linked worktree is read by its own reflog, not by the other worktree's commits", () => {
  const repo = repoOnFeat();
  const linked = join(mkdtempSync(join(tmpdir(), "sarhad-taken-linked-")), "tree");
  repo.run(`worktree add -q -b other ${linked}`);
  commit(repo, { file: "own" });
  mergeIntoMain(repo);
  const run = gitIn(linked);
  run("merge -q main");
  assert.equal(upstreamOf(repo.dir, { base: repo.base }), undefined);
  assert.deepEqual(upstreamOf(linked, { base: repo.base }), { ref: "main", onto: "main", count: 1 });
});

const NO_EVIDENCE: Record<string, (repo: Repo) => void> = {
  "no reflog": (repo) => rmSync(join(repo.dir, ".git/logs"), { recursive: true }),
  "a reflog that starts at the merge": (repo) => {
    const head = repo.run("rev-parse HEAD");
    writeFileSync(join(repo.dir, ".git/logs/refs/heads/feat"), `${repo.base} ${head} t <t@t> 1 +0000\tmerge main: Fast-forward\n`);
  },
  "a detached HEAD": (repo) => repo.run("checkout -q --detach"),
};

for (const [name, lose] of Object.entries(NO_EVIDENCE)) {
  test(`${name}: no hint, since the commits may be the branch's own`, () => {
    const repo = repoOnFeat();
    commitOnMain(repo);
    repo.run("merge -q main");
    lose(repo);
    assert.equal(upstreamOf(repo.dir, { base: repo.base }), undefined);
  });
}

test("a branch checked out in a fresh clone holds no evidence: no hint", () => {
  const origin = repoOnFeat();
  commit(origin, { file: "own" });
  mergeIntoMain(origin);
  const dir = mkdtempSync(join(tmpdir(), "sarhad-taken-fresh-"));
  origin.run(`clone -q ${origin.dir} ${dir}`);
  gitIn(dir)("checkout -q -b next origin/main");
  assert.equal(upstreamOf(dir, { base: origin.base }), undefined);
});
