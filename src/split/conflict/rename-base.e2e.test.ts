/** End-to-end: a rename/rename conflict's blocks show their base (l8), not "both sides added this file". */
import { after, test } from "node:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";

const CLI = fileURLToPath(new URL("../../cli.ts", import.meta.url));
const IDENTITY = { GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };

interface GitOptions {
  args: string[];
}

interface SectionOptions {
  markdown: string;
  heading: string;
}

const dirs: string[] = [];
after(() => { for (const dir of dirs) rmSync(dir, { recursive: true, force: true }); });

/** Runs git in repo and returns its stdout, failing the test if git fails. */
function git(repo: string, options: GitOptions): string {
  const result = spawnSync("git", options.args, { cwd: repo, encoding: "utf8", env: { ...process.env, ...IDENTITY } });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

/** The file's eight lines, with the last one (l8 in the base) given. */
function eightLines(last: string): string {
  return `l1\nl2\nl3\nl4\nl5\nl6\nl7\n${last}\n`;
}

/** Builds the rename/rename conflict from the bug report: up renames a.txt to x.txt, low2 renames it to y.txt, both edit l8. */
function renameConflictRepo(): string {
  const repo = mkdtempSync(join(tmpdir(), "sarhad-rename-base-"));
  dirs.push(repo);
  writeFileSync(join(repo, "a.txt"), eightLines("l8"));
  git(repo, { args: ["init", "-q", "-b", "main"] });
  git(repo, { args: ["add", "-A"] });
  git(repo, { args: ["commit", "-qm", "base"] });
  git(repo, { args: ["checkout", "-qb", "up"] });
  git(repo, { args: ["mv", "a.txt", "x.txt"] });
  writeFileSync(join(repo, "x.txt"), eightLines("UP8"));
  git(repo, { args: ["commit", "-qam", "up"] });
  git(repo, { args: ["checkout", "-q", "main"] });
  git(repo, { args: ["checkout", "-qb", "low2"] });
  git(repo, { args: ["mv", "a.txt", "y.txt"] });
  writeFileSync(join(repo, "y.txt"), eightLines("LOW8"));
  git(repo, { args: ["commit", "-qam", "low"] });
  git(repo, { args: ["checkout", "-q", "up"] });
  spawnSync("git", ["merge", "low2"], { cwd: repo, encoding: "utf8", env: { ...process.env, ...IDENTITY } });
  return repo;
}

/** The chunk section under a heading (`## x.txt:5-12`), up to the next heading; empty when absent. */
function sectionOf(options: SectionOptions): string {
  const parts = options.markdown.split("\n## ");
  return parts.find((part) => part.startsWith(options.heading)) ?? "";
}

test("split conflict: a rename/rename block shows the base line l8 and does not claim both sides added the file", () => {
  const repo = renameConflictRepo();
  const out = mkdtempSync(join(tmpdir(), "sarhad-rename-base-out-"));
  dirs.push(out);
  const result = spawnSync(process.execPath, [CLI, "split", "conflict", repo, "--max-tokens", "100000", "--out", out], { encoding: "utf8", timeout: 60_000 });
  assert.equal(result.status, 0, result.stderr);
  const markdown = readFileSync(join(out, "chunk-01.md"), "utf8");
  assert.doesNotMatch(markdown, /both sides added this file/);
  for (const heading of ["x.txt:5-12", "y.txt:5-12"]) {
    const section = sectionOf({ markdown, heading });
    assert.notEqual(section, "", `no chunk section for ${heading}`);
    assert.match(section, /^l8$/m, `the ${heading} base (l8) is not shown`);
  }
});
