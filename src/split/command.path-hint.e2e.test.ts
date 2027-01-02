// `--path '*.ts'` finds nothing in a folder, since a glob matches the whole path: the result names the glob that would.
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { tmpdir } from "node:os";

const CLI = fileURLToPath(new URL("../cli.ts", import.meta.url));

interface SarhadOptions {
  args: string[];
}

function sarhad(cwd: string, options: SarhadOptions) {
  return spawnSync(process.execPath, [CLI, ...options.args], { encoding: "utf8", cwd, timeout: 60_000 });
}

interface GitOptions {
  args: string[];
}

function git(cwd: string, options: GitOptions) {
  const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
  const run = spawnSync("git", options.args, { cwd, encoding: "utf8", timeout: 60_000, env });
  return run.stdout.trim();
}

function repoWith(files: Record<string, string>): string {
  const repo = mkdtempSync(join(tmpdir(), "sarhad-path-"));
  git(repo, { args: ["init", "-q", "-b", "main"] });
  write(repo, files);
  git(repo, { args: ["add", "-A"] });
  git(repo, { args: ["commit", "-qm", "base"] });
  return repo;
}

function write(repo: string, files: Record<string, string>): void {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(repo, path, ".."), { recursive: true });
    writeFileSync(join(repo, path), text);
  }
}

const HINT = "globs match the whole path from the repository's top, try";
const STUB = 'export function run(): number {\n  throw new Error("todo");\n}\n';

/** A repository whose src/util.ts and docs/a.md have uncommitted edits. */
function editedRepo(): string {
  const repo = repoWith({ "src/util.ts": "export const b = 1;\n", "docs/a.md": "one\n", "src/stub.ts": STUB });
  write(repo, { "src/util.ts": "export const b = 2;\n", "docs/a.md": "two\n" });
  return repo;
}

function resultOf(repo: string, options: SarhadOptions): string | undefined {
  const run = sarhad(repo, { args: ["split", ...options.args, "--max-tokens", "2000"] });
  assert.equal(run.status, 0, run.stderr);
  return run.stdout.split("\n").find((line) => line.startsWith("result:"));
}

const MISSED = "--path matched none of the changes since the base";
const REVIEWS: Record<string, { globs: string[]; ending: string }> = {
  "a glob that matches in a folder": { globs: ["*.ts"], ending: `; ${HINT} '**/*.ts'` },
  "a file name without its folder": { globs: ["util.ts"], ending: `; ${HINT} '**/util.ts'` },
  "two globs that match in folders": { globs: ["*.ts", "*.md"], ending: `; ${HINT} '**/*.ts', '**/*.md'` },
  "two globs, of which one matches nowhere": { globs: ["*.py", "*.ts"], ending: `; ${HINT} '**/*.ts'` },
  "a glob that matches nowhere": { globs: ["*.py"], ending: "" },
  "a glob that matches only files without changes": { globs: ["stub.ts"], ending: "" },
  "a glob with a leading slash": { globs: ["/src/*.ts"], ending: `; ${HINT} '**/src/*.ts'` },
  "a leading slash before **/": { globs: ["/**/util.ts"], ending: `; ${HINT} '**/util.ts'` },
  "a glob that starts with **/": { globs: ["**/*.py"], ending: "" },
};

for (const [name, { globs, ending }] of Object.entries(REVIEWS)) {
  test(`split review, ${name}`, () => {
    const paths = globs.flatMap((glob) => ["--path", glob]);
    assert.equal(resultOf(editedRepo(), { args: ["review", ".", ...paths] }), `result: nothing to split (${MISSED}${ending})`);
  });
}

test("split implement names the glob, with --match only when the file it finds matches", () => {
  const repo = editedRepo();
  assert.equal(resultOf(repo, { args: ["implement", ".", "--path", "*.ts"] }), `result: nothing to split (--path matched no non-empty text file; ${HINT} '**/*.ts')`);
  const missed = "--match matched no top-level entity in the files --path matched";
  assert.equal(resultOf(repo, { args: ["implement", ".", "--match", "todo", "--path", "stub.ts"] }), `result: nothing to split (${missed}; ${HINT} '**/stub.ts')`);
  assert.equal(resultOf(repo, { args: ["implement", ".", "--match", "todo", "--path", "util.ts"] }), `result: nothing to split (${missed})`);
});

test("split conflict names the glob that finds the unmerged file", () => {
  const repo = repoWith({ "src/a.ts": "export const a = 1;\n" });
  git(repo, { args: ["checkout", "-qb", "side"] });
  write(repo, { "src/a.ts": "export const a = 2;\n" });
  git(repo, { args: ["commit", "-qam", "side"] });
  git(repo, { args: ["checkout", "-q", "main"] });
  write(repo, { "src/a.ts": "export const a = 3;\n" });
  git(repo, { args: ["commit", "-qam", "main"] });
  git(repo, { args: ["merge", "-q", "side"] });
  assert.equal(resultOf(repo, { args: ["conflict", ".", "--path", "a.ts"] }), `result: nothing to split (--path matched none of the unmerged files; ${HINT} '**/a.ts')`);
});

test("--json keeps its fields: pathMatchedNone, and no hint", () => {
  const run = sarhad(editedRepo(), { args: ["split", "review", ".", "--path", "*.ts", "--max-tokens", "2000", "--json"] });
  const report: Record<string, unknown> = JSON.parse(run.stdout);
  assert.equal(report.pathMatchedNone, true);
  assert.equal("pathsToTry" in report, false);
});

test("split --help says what a --path glob matches", () => {
  const run = sarhad(tmpdir(), { args: ["split", "review", "--help"] });
  assert.match(run.stdout, /--path <glob> .*the glob matches the whole\n\s+path from the repository's top/);
});
