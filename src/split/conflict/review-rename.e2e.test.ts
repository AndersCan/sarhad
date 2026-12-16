/** End-to-end: adversarial checks of the base a rename/rename chunk shows (#360), against add/add, rebase, cherry-pick and other rename shapes. */
import { after, test } from "node:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";

const CLI = fileURLToPath(new URL("../../cli.ts", import.meta.url));
const IDENTITY = { GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };

interface GitOptions {
  args: string[];
  input?: string;
  allowFailure?: boolean;
}

interface SectionOptions {
  markdown: string;
  heading: string;
}

interface WriteOptions {
  path: string;
  text: string;
}

const dirs: string[] = [];
after(() => { for (const dir of dirs) rmSync(dir, { recursive: true, force: true }); });

/** Runs git in repo and returns its trimmed stdout; fails the test unless git succeeds or allowFailure is set. */
function git(repo: string, options: GitOptions): string {
  const result = spawnSync("git", options.args, { cwd: repo, encoding: "utf8", input: options.input, env: { ...process.env, ...IDENTITY } });
  if (!options.allowFailure) assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

/** A fresh repository on branch main, removed after the run. */
function newRepo(): string {
  const repo = mkdtempSync(join(tmpdir(), "sarhad-review-rename-"));
  dirs.push(repo);
  git(repo, { args: ["init", "-q", "-b", "main"] });
  return repo;
}

/** Writes a file under repo, creating its directories first. */
function write(repo: string, options: WriteOptions): void {
  mkdirSync(dirname(join(repo, options.path)), { recursive: true });
  writeFileSync(join(repo, options.path), options.text);
}

/** Runs `sarhad split conflict` on repo and returns chunk 1's markdown. */
function chunkOf(repo: string): string {
  const out = mkdtempSync(join(tmpdir(), "sarhad-review-rename-out-"));
  dirs.push(out);
  const result = spawnSync(process.execPath, [CLI, "split", "conflict", repo, "--max-tokens", "100000", "--out", out], { encoding: "utf8", timeout: 60_000 });
  assert.equal(result.status, 0, result.stderr);
  return readFileSync(join(out, "chunk-01.md"), "utf8");
}

/** The chunk section whose heading starts with the given text (`## x.txt:5-12`), up to the next heading; empty when absent. */
function sectionOf(options: SectionOptions): string {
  const parts = options.markdown.split("\n## ");
  return parts.find((part) => part.startsWith(options.heading)) ?? "";
}

/** The eight-line file whose last line is last. */
function eightLines(last: string): string {
  return `l1\nl2\nl3\nl4\nl5\nl6\nl7\n${last}\n`;
}

/** Commits the base a.txt (eight lines, l8 last) on main. */
function baseRepo(): string {
  const repo = newRepo();
  write(repo, { path: "a.txt", text: eightLines("l8") });
  git(repo, { args: ["add", "-A"] });
  git(repo, { args: ["commit", "-qm", "base"] });
  return repo;
}

test("review: a plain add/add still says both sides added the file", () => {
  const repo = newRepo();
  write(repo, { path: "b.txt", text: "base\n" });
  git(repo, { args: ["add", "-A"] });
  git(repo, { args: ["commit", "-qm", "base"] });
  git(repo, { args: ["checkout", "-qb", "up"] });
  write(repo, { path: "n.txt", text: "U\n" });
  git(repo, { args: ["add", "-A"] });
  git(repo, { args: ["commit", "-qm", "up"] });
  git(repo, { args: ["checkout", "-q", "main"] });
  git(repo, { args: ["checkout", "-qb", "low"] });
  write(repo, { path: "n.txt", text: "L\n" });
  git(repo, { args: ["add", "-A"] });
  git(repo, { args: ["commit", "-qm", "low"] });
  git(repo, { args: ["checkout", "-q", "up"] });
  git(repo, { args: ["merge", "-q", "low"], allowFailure: true });
  assert.match(sectionOf({ markdown: chunkOf(repo), heading: "n.txt:" }), /Base: none; both sides added this file\./);
});

test("review: a rename/rename merged with git merge shows the base l8 under each side", () => {
  const repo = baseRepo();
  git(repo, { args: ["checkout", "-qb", "up"] });
  git(repo, { args: ["mv", "a.txt", "x.txt"] });
  write(repo, { path: "x.txt", text: eightLines("UP8") });
  git(repo, { args: ["commit", "-qam", "up"] });
  git(repo, { args: ["checkout", "-q", "main"] });
  git(repo, { args: ["checkout", "-qb", "low"] });
  git(repo, { args: ["mv", "a.txt", "y.txt"] });
  write(repo, { path: "y.txt", text: eightLines("LOW8") });
  git(repo, { args: ["commit", "-qam", "low"] });
  git(repo, { args: ["checkout", "-q", "up"] });
  git(repo, { args: ["merge", "-q", "low"], allowFailure: true });
  const markdown = chunkOf(repo);
  for (const heading of ["x.txt:5-12", "y.txt:5-12"]) {
    assert.match(sectionOf({ markdown, heading }), /Base:\n\n```\nl8\n```/, `${heading} base`);
  }
});

test("review: a rename/rename during git rebase never claims a wrong base (not shown or l8, never none)", () => {
  const repo = baseRepo();
  git(repo, { args: ["checkout", "-qb", "feat"] });
  git(repo, { args: ["mv", "a.txt", "y.txt"] });
  write(repo, { path: "y.txt", text: eightLines("FEAT") });
  git(repo, { args: ["commit", "-qam", "feat"] });
  git(repo, { args: ["checkout", "-q", "main"] });
  git(repo, { args: ["mv", "a.txt", "x.txt"] });
  write(repo, { path: "x.txt", text: eightLines("MAIN") });
  git(repo, { args: ["commit", "-qam", "main"] });
  git(repo, { args: ["checkout", "-q", "feat"] });
  git(repo, { args: ["rebase", "main"], allowFailure: true });
  const markdown = chunkOf(repo);
  assert.doesNotMatch(markdown, /both sides added/);
  for (const heading of ["x.txt:5-12", "y.txt:5-12"]) {
    const section = sectionOf({ markdown, heading });
    assert.ok(section.includes("Base:\n\n```\nl8\n```") || section.includes("Base: not shown"), `${heading} base is neither l8 nor not shown`);
  }
});

test("review: a rename/rename during git cherry-pick never claims a wrong base", () => {
  const repo = baseRepo();
  git(repo, { args: ["checkout", "-qb", "feat"] });
  git(repo, { args: ["mv", "a.txt", "y.txt"] });
  write(repo, { path: "y.txt", text: eightLines("FEAT") });
  git(repo, { args: ["commit", "-qam", "feat"] });
  git(repo, { args: ["checkout", "-q", "main"] });
  git(repo, { args: ["mv", "a.txt", "x.txt"] });
  write(repo, { path: "x.txt", text: eightLines("MAIN") });
  git(repo, { args: ["commit", "-qam", "main"] });
  git(repo, { args: ["cherry-pick", "feat"], allowFailure: true });
  const markdown = chunkOf(repo);
  assert.doesNotMatch(markdown, /both sides added/);
  for (const heading of ["x.txt:5-12", "y.txt:5-12"]) {
    const section = sectionOf({ markdown, heading });
    assert.ok(section.includes("Base:\n\n```\nl8\n```") || section.includes("Base: not shown"), `${heading} base is neither l8 nor not shown`);
  }
});

test("review: a rename/rename beside an unrelated modify/modify keeps that file's base (m2) and the renamed blocks' base (l8)", () => {
  const repo = newRepo();
  write(repo, { path: "a.txt", text: eightLines("l8") });
  write(repo, { path: "m.txt", text: "m1\nm2\nm3\n" });
  git(repo, { args: ["add", "-A"] });
  git(repo, { args: ["commit", "-qm", "base"] });
  git(repo, { args: ["checkout", "-qb", "up"] });
  git(repo, { args: ["mv", "a.txt", "x.txt"] });
  write(repo, { path: "x.txt", text: eightLines("UP8") });
  write(repo, { path: "m.txt", text: "m1\nMU\nm3\n" });
  git(repo, { args: ["commit", "-qam", "up"] });
  git(repo, { args: ["checkout", "-q", "main"] });
  git(repo, { args: ["checkout", "-qb", "low"] });
  git(repo, { args: ["mv", "a.txt", "y.txt"] });
  write(repo, { path: "y.txt", text: eightLines("LOW8") });
  write(repo, { path: "m.txt", text: "m1\nML\nm3\n" });
  git(repo, { args: ["commit", "-qam", "low"] });
  git(repo, { args: ["checkout", "-q", "up"] });
  git(repo, { args: ["merge", "-q", "low"], allowFailure: true });
  const markdown = chunkOf(repo);
  assert.match(sectionOf({ markdown, heading: "m.txt:" }), /Base:\n\n```\nm2\n```/);
  for (const heading of ["x.txt:5-12", "y.txt:5-12"]) {
    assert.match(sectionOf({ markdown, heading }), /Base:\n\n```\nl8\n```/, `${heading} base`);
  }
});

test("review: a rename on one side and a conflicting edit on the other shows the base l8", () => {
  const repo = baseRepo();
  git(repo, { args: ["checkout", "-qb", "up"] });
  git(repo, { args: ["mv", "a.txt", "x.txt"] });
  write(repo, { path: "x.txt", text: eightLines("UP8") });
  git(repo, { args: ["commit", "-qam", "up"] });
  git(repo, { args: ["checkout", "-q", "main"] });
  git(repo, { args: ["checkout", "-qb", "low"] });
  write(repo, { path: "a.txt", text: eightLines("LOW8") });
  git(repo, { args: ["commit", "-qam", "low"] });
  git(repo, { args: ["checkout", "-q", "up"] });
  git(repo, { args: ["merge", "-q", "low"], allowFailure: true });
  const markdown = chunkOf(repo);
  assert.match(sectionOf({ markdown, heading: "x.txt:5-12" }), /Base:\n\n```\nl8\n```/);
});

test("review: a rename/delete (ours renames, theirs deletes) does not claim both sides added the file", () => {
  const repo = baseRepo();
  git(repo, { args: ["checkout", "-qb", "up"] });
  git(repo, { args: ["mv", "a.txt", "x.txt"] });
  write(repo, { path: "x.txt", text: eightLines("UP8") });
  git(repo, { args: ["commit", "-qam", "up"] });
  git(repo, { args: ["checkout", "-q", "main"] });
  git(repo, { args: ["checkout", "-qb", "low"] });
  git(repo, { args: ["rm", "-q", "a.txt"] });
  git(repo, { args: ["commit", "-qm", "low rm"] });
  git(repo, { args: ["checkout", "-q", "up"] });
  git(repo, { args: ["merge", "-q", "low"], allowFailure: true });
  assert.doesNotMatch(chunkOf(repo), /both sides added/);
});

test("review: a rename/delete (ours deletes, theirs renames) does not claim both sides added the file", () => {
  const repo = baseRepo();
  git(repo, { args: ["checkout", "-qb", "up"] });
  git(repo, { args: ["rm", "-q", "a.txt"] });
  git(repo, { args: ["commit", "-qm", "up rm"] });
  git(repo, { args: ["checkout", "-q", "main"] });
  git(repo, { args: ["checkout", "-qb", "low"] });
  git(repo, { args: ["mv", "a.txt", "y.txt"] });
  write(repo, { path: "y.txt", text: eightLines("LOW8") });
  git(repo, { args: ["commit", "-qam", "low"] });
  git(repo, { args: ["checkout", "-q", "up"] });
  git(repo, { args: ["merge", "-q", "low"], allowFailure: true });
  assert.doesNotMatch(chunkOf(repo), /both sides added/);
});

test("review: a hand-built index with only a.txt stage 1 and x.txt stage 2 shows no base and does not say renamed on both sides", () => {
  const repo = baseRepo();
  const blob = git(repo, { args: ["rev-parse", "HEAD:a.txt"] });
  write(repo, { path: "x.txt", text: "l1\nl2\nl3\nl4\nl5\nl6\nl7\n<<<<<<< HEAD\nUP8\n=======\nLOW8\n>>>>>>> other\n" });
  git(repo, { args: ["update-index", "--index-info"], input: `100644 ${blob} 1\ta.txt\n100644 ${blob} 2\tx.txt\n` });
  const section = sectionOf({ markdown: chunkOf(repo), heading: "x.txt:5-12" });
  assert.notEqual(section, "", "no chunk section for x.txt:5-12");
  assert.doesNotMatch(section, /Base:\n\n```\nl8\n```/, "x.txt shows a base it cannot pair");
  assert.doesNotMatch(section, /renamed on both sides/, "a one-sided unpaired file is described as renamed on both sides");
});

test("review: two rename/rename pairs (ambiguous) show not shown, never a wrong base", () => {
  const repo = newRepo();
  write(repo, { path: "a.txt", text: eightLines("l8") });
  write(repo, { path: "b.txt", text: eightLines("l8") });
  git(repo, { args: ["add", "-A"] });
  git(repo, { args: ["commit", "-qm", "base"] });
  git(repo, { args: ["checkout", "-qb", "up"] });
  git(repo, { args: ["mv", "a.txt", "x.txt"] });
  write(repo, { path: "x.txt", text: eightLines("UP8") });
  git(repo, { args: ["mv", "b.txt", "z.txt"] });
  write(repo, { path: "z.txt", text: eightLines("UPB") });
  git(repo, { args: ["commit", "-qam", "up"] });
  git(repo, { args: ["checkout", "-q", "main"] });
  git(repo, { args: ["checkout", "-qb", "low"] });
  git(repo, { args: ["mv", "a.txt", "y.txt"] });
  write(repo, { path: "y.txt", text: eightLines("LOW8") });
  git(repo, { args: ["mv", "b.txt", "w.txt"] });
  write(repo, { path: "w.txt", text: eightLines("LOWB") });
  git(repo, { args: ["commit", "-qam", "low"] });
  git(repo, { args: ["checkout", "-q", "up"] });
  git(repo, { args: ["merge", "-q", "low"], allowFailure: true });
  const markdown = chunkOf(repo);
  assert.doesNotMatch(markdown, /Base:\n\n```\nl8\n```/, "an ambiguous pairing shows the l8 base");
  assert.doesNotMatch(markdown, /both sides added/);
});

test("review: a rename/rename in subdirectories with spaces in the names shows its base", () => {
  const repo = newRepo();
  write(repo, { path: "dir a/my file.txt", text: "a\nb\nc\nd\ne\nf\ng\nBASE\n" });
  git(repo, { args: ["add", "-A"] });
  git(repo, { args: ["commit", "-qm", "base"] });
  git(repo, { args: ["checkout", "-qb", "up"] });
  mkdirSync(join(repo, "dir a/new dir"), { recursive: true });
  git(repo, { args: ["mv", "dir a/my file.txt", "dir a/new dir/x y.txt"] });
  write(repo, { path: "dir a/new dir/x y.txt", text: "a\nb\nc\nd\ne\nf\ng\nUPX\n" });
  git(repo, { args: ["commit", "-qam", "up"] });
  git(repo, { args: ["checkout", "-q", "main"] });
  git(repo, { args: ["checkout", "-qb", "low"] });
  git(repo, { args: ["mv", "dir a/my file.txt", "dir a/z.txt"] });
  write(repo, { path: "dir a/z.txt", text: "a\nb\nc\nd\ne\nf\ng\nLOWZ\n" });
  git(repo, { args: ["commit", "-qam", "low"] });
  git(repo, { args: ["checkout", "-q", "up"] });
  git(repo, { args: ["merge", "-q", "low"], allowFailure: true });
  const markdown = chunkOf(repo);
  assert.match(sectionOf({ markdown, heading: "dir a/new dir/x y.txt:5-12" }), /Base:\n\n```\nBASE\n```/);
});

test("review: each block of a two-block rename/rename shows only its own base line", () => {
  const repo = newRepo();
  write(repo, { path: "a.txt", text: "1\n2\n3\n4\n5\n6\n7\n8\n9\n" });
  git(repo, { args: ["add", "-A"] });
  git(repo, { args: ["commit", "-qm", "base"] });
  git(repo, { args: ["checkout", "-qb", "up"] });
  git(repo, { args: ["mv", "a.txt", "x.txt"] });
  write(repo, { path: "x.txt", text: "1\nU2\n3\n4\n5\n6\n7\nU8\n9\n" });
  git(repo, { args: ["commit", "-qam", "up"] });
  git(repo, { args: ["checkout", "-q", "main"] });
  git(repo, { args: ["checkout", "-qb", "low"] });
  git(repo, { args: ["mv", "a.txt", "y.txt"] });
  write(repo, { path: "y.txt", text: "1\nL2\n3\n4\n5\n6\n7\nL8\n9\n" });
  git(repo, { args: ["commit", "-qam", "low"] });
  git(repo, { args: ["checkout", "-q", "up"] });
  git(repo, { args: ["merge", "-q", "low"], allowFailure: true });
  const markdown = chunkOf(repo);
  assert.match(sectionOf({ markdown, heading: "x.txt:1-9" }), /Base:\n\n```\n2\n```/);
  assert.match(sectionOf({ markdown, heading: "x.txt:9-17" }), /Base:\n\n```\n8\n```/);
});
