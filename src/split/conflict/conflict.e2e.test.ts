import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { tmpdir } from "node:os";

const CLI = fileURLToPath(new URL("../../cli.ts", import.meta.url));
const ENV = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };

const BASE = "export function add(a: number, b: number): number {\n  return a + b;\n}\n\nexport function format(n: number): string {\n  return `$${n}`;\n}\n";
const MAIN = BASE.replace("a + b;", "b + a;").replace("`$${n}`", "`$${n.toFixed(2)}`");
const FEATURE = BASE.replace("a + b;", "a + b + 0;").replace("`$${n}`", "`USD ${n}`");

interface GitOptions {
  args: string[];
}

function git(repo: string, options: GitOptions): string {
  return spawnSync("git", options.args, { cwd: repo, encoding: "utf8", env: ENV, timeout: 60_000 }).stdout.trim();
}

interface CommitOptions {
  files: Record<string, string>;
  message: string;
}

function commit(repo: string, options: CommitOptions): string {
  for (const [path, text] of Object.entries(options.files)) writeFileSync(join(repo, path), text);
  git(repo, { args: ["add", "-A"] });
  git(repo, { args: ["commit", "-qm", options.message] });
  return git(repo, { args: ["rev-parse", "--short=7", "HEAD"] });
}

interface DivergedOptions {
  /** Files feature commits as "other" before its "fills" commit. */
  first?: Record<string, string>;
}

/** A repo whose `main` and `feature` both changed both functions of money.ts since `base`, and the short shas of each tip. */
function diverged(options: DivergedOptions = {}): { repo: string; main: string; feature: string } {
  const repo = mkdtempSync(join(tmpdir(), "sarhad-sides-"));
  git(repo, { args: ["init", "-q", "-b", "main"] });
  commit(repo, { files: { "money.ts": BASE }, message: "base" });
  git(repo, { args: ["checkout", "-qb", "feature"] });
  if (options.first) commit(repo, { files: options.first, message: "other" });
  const feature = commit(repo, { files: { "money.ts": FEATURE }, message: "fills" });
  git(repo, { args: ["checkout", "-q", "main"] });
  const main = commit(repo, { files: { "money.ts": MAIN }, message: "main change" });
  return { repo, main, feature };
}

/** Runs `split conflict --out` and returns the only chunk file's text. */
function onlyChunk(repo: string): string {
  const run = spawnSync(process.execPath, [CLI, "split", "conflict", ".", "--max-tokens", "8000", "--out", "out"], { cwd: repo, encoding: "utf8", timeout: 60_000 });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /result: 1 chunk/);
  return readFileSync(join(repo, "out", "chunk-01.md"), "utf8");
}

/** The lines of a chunk's block between its markers: the upper side's first line and the lower side's last. */
function sideLines(chunk: string): { upper: string; lower: string } {
  const lines = chunk.split("\n");
  const open = lines.findIndex((line) => line.startsWith("<<<<<<< "));
  const close = lines.findIndex((line) => line.startsWith(">>>>>>> "));
  return { upper: lines[open + 1], lower: lines[close - 1] };
}

const BLOCK_BASE = "Base:\n\n```\n  return a + b;\n}\n\nexport function format(n: number): string {\n  return `$${n}`;\n```";

test("conflict sides: a rebase names the branch rebased onto as the upper side and the replayed commit as the lower", () => {
  const { repo, main, feature } = diverged();
  git(repo, { args: ["checkout", "-q", "feature"] });
  git(repo, { args: ["rebase", "main"] });
  const chunk = onlyChunk(repo);
  assert.ok(chunk.includes([
    `Git is rebasing feature onto main (${main}).`,
    `Upper side (after \`<<<<<<<\`): main (${main}), the branch being rebased onto, at HEAD ${main} "main change".`,
    `Lower side (before \`>>>>>>>\`): your commit ${feature} "fills" from feature, being replayed onto it.`,
    "Base (under each block): the text both sides started from.",
  ].join("\n")), chunk);
  // The words match the text: the upper side holds main's line, the lower side feature's.
  assert.deepEqual(sideLines(chunk), { upper: "  return b + a;", lower: "  return `USD ${n}`;" });
  assert.ok(chunk.includes(BLOCK_BASE), chunk);
});

test("conflict sides: a rebase past a replayed commit says HEAD holds the commits already replayed", () => {
  const { repo, main, feature } = diverged({ first: { "other.ts": "export const other = 1;\n" } });
  git(repo, { args: ["checkout", "-q", "feature"] });
  git(repo, { args: ["rebase", "main"] });
  const head = git(repo, { args: ["rev-parse", "--short=7", "HEAD"] });
  assert.notEqual(head, main);
  const chunk = onlyChunk(repo);
  assert.ok(chunk.includes(`Upper side (after \`<<<<<<<\`): main (${main}), the branch being rebased onto, at HEAD ${head} "other", with the commits this rebase already replayed.`), chunk);
  assert.ok(chunk.includes(`Lower side (before \`>>>>>>>\`): your commit ${feature} "fills" from feature, being replayed onto it.`), chunk);
});

test("conflict sides: a merge names the checked-out branch as the upper side and the merged branch as the lower", () => {
  const { repo, main, feature } = diverged();
  git(repo, { args: ["merge", "feature"] });
  const chunk = onlyChunk(repo);
  assert.ok(chunk.includes([
    `Git is merging feature (${feature}) into main.`,
    `Upper side (after \`<<<<<<<\`): main, checked out, at HEAD ${main} "main change".`,
    `Lower side (before \`>>>>>>>\`): feature (${feature}), being merged in, at ${feature} "fills".`,
  ].join("\n")), chunk);
  assert.deepEqual(sideLines(chunk), { upper: "  return b + a;", lower: "  return `USD ${n}`;" });
  assert.ok(chunk.includes(BLOCK_BASE), chunk);
});

test("conflict sides: a cherry-pick names the checked-out branch as the upper side and the picked commit as the lower", () => {
  const { repo, main, feature } = diverged();
  git(repo, { args: ["cherry-pick", "feature"] });
  const chunk = onlyChunk(repo);
  assert.ok(chunk.includes([
    `Git is cherry-picking ${feature} "fills" onto main.`,
    `Upper side (after \`<<<<<<<\`): main, checked out, at HEAD ${main} "main change".`,
    `Lower side (before \`>>>>>>>\`): the commit being cherry-picked, ${feature} "fills".`,
  ].join("\n")), chunk);
  assert.deepEqual(sideLines(chunk), { upper: "  return b + a;", lower: "  return `USD ${n}`;" });
  assert.ok(chunk.includes(BLOCK_BASE), chunk);
});

test("conflict sides: a revert's lower side is the code before the reverted commit, and its base the code that commit left", () => {
  const { repo, main } = diverged();
  const again = commit(repo, { files: { "money.ts": MAIN.replace("b + a;", "b + a + 1;") }, message: "main again" });
  git(repo, { args: ["revert", "--no-edit", main] });
  const chunk = onlyChunk(repo);
  assert.ok(chunk.includes([
    `Git is reverting ${main} "main change" on main.`,
    `Upper side (after \`<<<<<<<\`): main, checked out, at HEAD ${again} "main again".`,
    `Lower side (before \`>>>>>>>\`): the code as it was before ${main}, which the revert brings back.`,
    `Base (under each block): the code as ${main} left it.`,
  ].join("\n")), chunk);
  assert.deepEqual(sideLines(chunk), { upper: "  return b + a + 1;", lower: "  return a + b;" });
  assert.ok(chunk.includes("Base:\n\n```\n  return b + a;\n```"), chunk);
});

test("conflict sides: a file both sides added has no base, and --json carries the sides and each block's base", () => {
  const { repo, feature } = diverged();
  git(repo, { args: ["checkout", "-q", "feature"] });
  commit(repo, { files: { "new.ts": "export const x = 1;\n" }, message: "feature adds" });
  git(repo, { args: ["checkout", "-q", "main"] });
  commit(repo, { files: { "new.ts": "export const x = 2;\n" }, message: "main adds" });
  git(repo, { args: ["merge", "feature"] });
  const run = spawnSync(process.execPath, [CLI, "split", "conflict", ".", "--max-tokens", "8000", "--json"], { cwd: repo, encoding: "utf8", timeout: 60_000 });
  assert.equal(run.status, 0, run.stderr);
  const report = JSON.parse(run.stdout);
  assert.equal(report.sides.operation, "merge");
  assert.equal(report.sides.lower, `feature (${git(repo, { args: ["rev-parse", "--short=7", "feature"] })}), being merged in, at ${git(repo, { args: ["rev-parse", "--short=7", "feature"] })} "feature adds"`);
  const units: { file: string; base: unknown }[] = report.chunks.flatMap((chunk: { units: unknown[] }) => chunk.units);
  assert.deepEqual(units.find((unit) => unit.file === "new.ts")?.base, { kind: "added" });
  assert.deepEqual(units.find((unit) => unit.file === "money.ts")?.base, { kind: "shown", lines: ["  return a + b;", "}", "", "export function format(n: number): string {", "  return `$${n}`;"], alsoCovers: [] });
  assert.notEqual(feature, "");
});
