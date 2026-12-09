import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { once } from "node:events";
import { parseArgs } from "../args.ts";
import { split } from "./command.ts";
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
  const repo = mkdtempSync(join(tmpdir(), "sarhad-split-"));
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

interface SplitReport {
  chunks: { units: { file: string }[] }[];
}

interface ReviewOptions {
  args: string[];
}

/** The files a `split review --json` run reviews, with the extra arguments given. */
function reviewedFiles(repo: string, options: ReviewOptions): Set<string> {
  const run = sarhad(repo, { args: ["split", "review", "--max-tokens", "500", "--json", ...options.args] });
  assert.equal(run.status, 0, run.stderr);
  const report: SplitReport = JSON.parse(run.stdout);
  return new Set(report.chunks.flatMap((chunk) => chunk.units.map((unit) => unit.file)));
}

test("out: a tracked chunk file in --out is reviewed and never overwritten", () => {
  const repo = repoWith({
    "docs/chunk-01.md": "# my notes\n",
    "f.ts": "export function f() {\n  return 1;\n}\n",
  });
  write(repo, {
    "docs/chunk-01.md": "# my notes, edited and not yet committed\n",
    "f.ts": "export function f() {\n  return 2;\n}\n",
  });

  assert.ok(reviewedFiles(repo, { args: [] }).has("docs/chunk-01.md"), "the tracked chunk file is reviewed");

  const refused = sarhad(repo, { args: ["split", "review", "--max-tokens", "500", "--out", "docs"] });
  assert.equal(refused.status, 2, refused.stderr);
  assert.equal(refused.stdout, "");
  assert.match(refused.stderr, /--out docs: chunk-01\.md is tracked by git; choose a folder without tracked chunk files/);
  assert.equal(readFileSync(join(repo, "docs/chunk-01.md"), "utf8"), "# my notes, edited and not yet committed\n");
});

test("out: an untracked chunk file in --out is a run's own output and left out of the review", () => {
  const repo = repoWith({
    "docs/notes.md": "# notes\n",
    "guide/chunk-02.md": "# guide\n",
    "f.ts": "export function f() {\n  return 1;\n}\n",
  });
  write(repo, {
    "docs/notes.md": "# notes, edited\n",
    "guide/chunk-02.md": "# guide, edited\n",
    "f.ts": "export function f() {\n  return 2;\n}\n",
    "docs/chunk-01.md": "# left by an earlier run\n",
    "docs/draft.md": "# a new note, not a chunk\n",
  });

  const reviewed = reviewedFiles(repo, { args: ["--out", "docs"] });
  assert.deepEqual([...reviewed].sort(), ["docs/draft.md", "docs/notes.md", "f.ts", "guide/chunk-02.md"]);
});

test("out: an untracked chunk file at the repo root is left out when --out is the root", () => {
  const repo = repoWith({
    "f.ts": "export function f() {\n  return 1;\n}\n",
  });
  write(repo, {
    "f.ts": "export function f() {\n  return 2;\n}\n",
    "chunk-01.md": "# left by an earlier run\n",
  });

  const reviewed = reviewedFiles(repo, { args: ["--out", "."] });
  assert.deepEqual([...reviewed].sort(), ["f.ts"]);
});

test("out: a tracked chunk-NN.yaml refuses only in implement mode", () => {
  const repo = repoWith({
    "docs/chunk-01.yaml": "scopes: {}\n",
    "f.ts": "export function f() {\n  return 1;\n}\n",
  });
  write(repo, {
    "f.ts": "export function f() {\n  return 2;\n}\n",
  });

  const implement = sarhad(repo, { args: ["split", "implement", "--max-tokens", "500", "--out", "docs"] });
  assert.equal(implement.status, 2, implement.stderr);
  assert.equal(implement.stdout, "");
  assert.match(implement.stderr, /--out docs: chunk-01\.yaml is tracked by git/);

  const review = sarhad(repo, { args: ["split", "review", "--max-tokens", "500", "--out", "docs"] });
  assert.equal(review.status, 0, review.stderr);
  assert.equal(readFileSync(join(repo, "docs/chunk-01.yaml"), "utf8"), "scopes: {}\n");
});

test("out: a chunk file tracked by the repository that holds --out is kept", () => {
  const repo = repoWith({
    "f.ts": "export function f() {\n  return 1;\n}\n",
  });
  const other = repoWith({
    "docs/chunk-07.md": "# keep me\n",
  });
  write(repo, {
    "f.ts": "export function f() {\n  return 2;\n}\n",
  });
  write(other, {
    "docs/chunk-03.md": "# left by an earlier run\n",
  });
  const out = join(other, "docs");

  const run = sarhad(repo, { args: ["split", "review", "--max-tokens", "500", "--out", out] });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(readFileSync(join(other, "docs/chunk-07.md"), "utf8"), "# keep me\n");
  assert.equal(existsSync(join(other, "docs/chunk-03.md")), false, "an untracked chunk file of the other repository is removed");
  assert.equal(existsSync(join(other, "docs/chunk-01.md")), true, "the run's chunk is written");

  const tracked = repoWith({
    "docs/chunk-01.md": "# tracked in the other repository\n",
  });
  const refused = sarhad(repo, { args: ["split", "review", "--max-tokens", "500", "--out", join(tracked, "docs")] });
  assert.equal(refused.status, 2, refused.stderr);
  assert.equal(refused.stdout, "");
  assert.match(refused.stderr, /chunk-01\.md is tracked by git/);
  assert.equal(readFileSync(join(tracked, "docs/chunk-01.md"), "utf8"), "# tracked in the other repository\n");

  const loose = join(mkdtempSync(join(tmpdir(), "sarhad-loose-")), "docs");
  const outside = sarhad(repo, { args: ["split", "review", "--max-tokens", "500", "--out", loose] });
  assert.equal(outside.status, 0, outside.stderr);
  assert.equal(existsSync(join(loose, "chunk-01.md")), true, "a folder in no repository is written");
});

test("out: a chunk-1.md that no run writes is kept", () => {
  const repo = repoWith({
    "f.ts": "export function f() {\n  return 1;\n}\n",
  });
  write(repo, {
    "f.ts": "export function f() {\n  return 2;\n}\n",
    "docs/chunk-1.md": "# my notes\n",
    "docs/chunk-07.md": "# left by an earlier run\n",
    "docs/chunk-123.yaml": "scopes: {}\n",
  });

  const run = sarhad(repo, { args: ["split", "review", "--max-tokens", "500", "--out", "docs"] });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(readFileSync(join(repo, "docs/chunk-1.md"), "utf8"), "# my notes\n");
  assert.equal(existsSync(join(repo, "docs/chunk-07.md")), false, "an untracked two-digit chunk file is removed");
  assert.equal(existsSync(join(repo, "docs/chunk-123.yaml")), false, "an untracked three-digit chunk file is removed");
  assert.equal(existsSync(join(repo, "docs/chunk-01.md")), true, "the run's chunk is written");
});

test("out: a file or an unwritable folder as --out is refused in plain words", () => {
  const repo = repoWith({
    "f.ts": "export function f() {\n  return 1;\n}\n",
  });
  write(repo, {
    "f.ts": "export function f() {\n  return 2;\n}\n",
    "afile": "not a folder\n",
  });

  const asFile = sarhad(repo, { args: ["split", "review", "--max-tokens", "500", "--out", "afile"] });
  assert.equal(asFile.status, 2, asFile.stderr);
  assert.equal(asFile.stdout, "");
  assert.match(asFile.stderr, /--out afile is a file; give a folder/);
  assert.equal(readFileSync(join(repo, "afile"), "utf8"), "not a folder\n");

  const readOnly = join(repo, "readOnly");
  mkdirSync(readOnly);
  chmodSync(readOnly, 0o555);
  try {
    const denied = sarhad(repo, { args: ["split", "review", "--max-tokens", "500", "--out", "readOnly"] });
    assert.equal(denied.status, 2, denied.stderr);
    assert.equal(denied.stdout, "");
    assert.match(denied.stderr, /--out readOnly: cannot write there \(permission denied\)/);
  } finally {
    chmodSync(readOnly, 0o755);
  }
});

interface ArgvOptions {
  argv: string[];
}

/** The message parseArgs refuses the arguments with, or undefined when it accepts them. */
function refusalOf(options: ArgvOptions): string | undefined {
  const parsed = parseArgs(options.argv);
  return parsed.ok ? undefined : parsed.error.message;
}

test("args: an empty --out, --base, --tiers or --path is a usage error", () => {
  const repo = repoWith({
    "f.ts": "export function f() {\n  return 1;\n}\n",
  });
  write(repo, {
    "f.ts": "export function f() {\n  return 2;\n}\n",
    "chunk-03.md": "# left by an earlier run\n",
  });

  for (const args of [["--out", ""], ["--out="]]) {
    const run = sarhad(repo, { args: ["split", "review", "--max-tokens", "500", ...args] });
    assert.equal(run.status, 2, run.stderr);
    assert.equal(run.stdout, "");
    assert.equal(run.stderr.split("\n")[0], "sarhad: --out needs a value");
    assert.match(run.stderr, /^usage: sarhad split /m);
  }
  assert.equal(readFileSync(join(repo, "chunk-03.md"), "utf8"), "# left by an earlier run\n", "an untracked chunk file is not removed");
  assert.equal(existsSync(join(repo, "chunk-01.md")), false, "nothing is written to the repository root");

  assert.equal(refusalOf({ argv: ["split", "review", "--max-tokens", "500", "--out", ""] }), "--out needs a value");
  assert.equal(refusalOf({ argv: ["split", "review", "--max-tokens", "500", "--base", ""] }), "--base needs a value");
  assert.equal(refusalOf({ argv: ["split", "review", "--max-tokens", "500", "--tiers", ""] }), "--tiers needs a value");
  assert.equal(refusalOf({ argv: ["split", "review", "--max-tokens", "500", "--path", ""] }), "--path needs a value");
  assert.equal(refusalOf({ argv: ["split", "review", "--max-tokens", "500", "--path", "src/**", "--path", ""] }), "--path needs a value");
  assert.equal(refusalOf({ argv: ["split", "review", "--max-tokens", "500", "--path", "src/**", "--path", "lib/**", "--out", "docs"] }), undefined);
  assert.equal(refusalOf({ argv: ["split", "review", "--max-tokens", "500", "--base", "main", "--tiers", "tiers.json", "--out", "docs"] }), undefined);
});

test("args: an option value starting with a dash gets sarhad's own message", () => {
  const repo = repoWith({
    "f.ts": "export function f() {\n  return 1;\n}\n",
  });

  assert.equal(refusalOf({ argv: ["split", "review", "--max-tokens", "-5"] }), `--max-tokens must be a positive whole number, not "-5"`);
  assert.equal(
    refusalOf({ argv: ["split", "conflict", "--max-tokens", "2000", "--out", "--json"] }),
    "--out needs a value (to give one that starts with a dash, write --out=<value>)",
  );
  assert.equal(
    refusalOf({ argv: ["split", "review", "--max-tokens", "500", "--base", "-x"] }),
    "--base needs a value (to give one that starts with a dash, write --base=<value>)",
  );
  assert.equal(
    refusalOf({ argv: ["split", "review", "--max-tokens", "500", "--path", "-q"] }),
    "--path needs a value (to give one that starts with a dash, write --path=<value>)",
  );
  assert.equal(
    refusalOf({ argv: ["split", "review", "--max-tokens", "500", "--out", "-5"] }),
    "--out needs a value (to give one that starts with a dash, write --out=<value>)",
  );
  assert.equal(
    refusalOf({ argv: ["split", "review", "--max-tokens", "-x"] }),
    "--max-tokens needs a value (to give one that starts with a dash, write --max-tokens=<value>)",
  );

  const run = sarhad(repo, { args: ["split", "review", "--max-tokens", "-5"] });
  assert.equal(run.status, 2, run.stderr);
  assert.equal(run.stdout, "");
  assert.equal(run.stderr.split("\n")[0], `sarhad: --max-tokens must be a positive whole number, not "-5"`);
  assert.match(run.stderr, /^usage: sarhad split /m);
});

test("json: says when --path matched none of what the mode found", () => {
  const repo = repoWith({ "a.ts": "export const a = 1;\n" });
  write(repo, { "a.ts": "export const a = 2;\n" });

  const missReview = sarhad(repo, { args: ["split", "review", "--max-tokens", "500", "--path", "nomatch/**", "--json"] });
  assert.equal(missReview.status, 0, missReview.stderr);
  assert.match(missReview.stdout, /\],\n  "pathMatchedNone": true\n\}\n$/);

  const missImplement = sarhad(repo, { args: ["split", "implement", "--max-tokens", "2000", "--path", "scr/**", "--json"] });
  assert.equal(missImplement.status, 0, missImplement.stderr);
  assert.match(missImplement.stdout, /\],\n  "pathMatchedNone": true\n\}\n$/);

  const matched = sarhad(repo, { args: ["split", "review", "--max-tokens", "500", "--path", "a.ts", "--json"] });
  assert.equal(matched.status, 0, matched.stderr);
  assert.doesNotMatch(matched.stdout, /pathMatchedNone/);

  const clean = repoWith({ "a.ts": "export const a = 1;\n" });
  const nothing = sarhad(clean, { args: ["split", "review", "--max-tokens", "500", "--json"] });
  assert.equal(nothing.status, 0, nothing.stderr);
  assert.doesNotMatch(nothing.stdout, /pathMatchedNone/);
});

test("cli: a reader that closes the pipe early gets no stack trace", { timeout: 30_000 }, async () => {
  const base = Array.from({ length: 1500 }, (_, index) => `export const v${index} = 1;\n\n\n\n\n\n\n\n`).join("");
  const repo = repoWith({ "a.ts": base });
  write(repo, { "a.ts": base.replaceAll("= 1;", "= 2;") });

  const child = spawn(process.execPath, [CLI, "split", "review", "--max-tokens", "3000", "--json"], { cwd: repo });
  let stderr = "";
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk: string) => {
    stderr += chunk;
  });
  const exited = once(child, "exit");
  const [first]: Buffer[] = await once(child.stdout, "data");
  assert.ok(first.length > 0, "the report starts to print");
  child.stdout.destroy();

  const [code]: number[] = await exited;
  assert.doesNotMatch(stderr, /EPIPE|Error/);
  assert.equal(code, 0, stderr);
});

test("cli: a bare repository or a .git folder is refused with what to give instead", () => {
  const root = mkdtempSync(join(tmpdir(), "sarhad-bare-"));
  const repo = repoWith({ "a.ts": "export const a = 1;\n" });
  git(root, { args: ["clone", "-q", "--bare", repo, join(root, "bare.git")] });
  git(root, { args: ["init", "-q", "--bare", join(root, "empty.git")] });

  const refused = [join(root, "bare.git"), join(repo, ".git"), join(root, "empty.git")];
  for (const path of refused) {
    const run = sarhad(root, { args: ["split", "conflict", path, "--max-tokens", "2000"] });
    assert.equal(run.status, 2, run.stderr);
    assert.match(run.stderr, /is a bare repository or a \.git folder, not a work tree/);
  }
});

test("out: tracked chunk files are found under a folder named in another case or with non-ASCII letters", () => {
  const probe = mkdtempSync(join(tmpdir(), "sarhad-case-"));
  writeFileSync(join(probe, "x"), "x");
  const caseInsensitive = existsSync(join(probe, "X"));
  if (caseInsensitive) {
    const repo = repoWith({
      "docs/chunk-01.md": "# my notes\n",
      "docs/chunk-07.md": "# my other notes\n",
      "f.ts": "export function f() {\n  return 1;\n}\n",
    });
    write(repo, { "f.ts": "export function f() {\n  return 2;\n}\n" });

    const upper = sarhad(repo, { args: ["split", "review", "--max-tokens", "500", "--out", "DOCS"] });
    assert.equal(upper.status, 2, upper.stderr);
    assert.equal(upper.stdout, "");
    assert.equal(readFileSync(join(repo, "docs/chunk-01.md"), "utf8"), "# my notes\n");
    assert.equal(readFileSync(join(repo, "docs/chunk-07.md"), "utf8"), "# my other notes\n");

    const onlySeven = repoWith({
      "docs/chunk-07.md": "# my other notes\n",
      "f.ts": "export function f() {\n  return 1;\n}\n",
    });
    write(onlySeven, { "f.ts": "export function f() {\n  return 2;\n}\n", "docs/chunk-01.md": "# left by an earlier run\n" });
    const oneChunk = sarhad(onlySeven, { args: ["split", "review", "--max-tokens", "500", "--out", "DOCS"] });
    assert.equal(oneChunk.status, 0, oneChunk.stderr);
    assert.equal(readFileSync(join(onlySeven, "docs/chunk-07.md"), "utf8"), "# my other notes\n", "a tracked chunk file that no write clashes with is kept");
  }

  const repo = repoWith({
    "ø/chunk-01.md": "# my notes\n",
    "ø/chunk-05.md": "# my notes, five\n",
    "ø/chunk-07.md": "# my other notes\n",
    "f.ts": "export function f() {\n  return 1;\n}\n",
  });
  write(repo, {
    "ø/chunk-05.md": "# my notes, five, edited\n",
    "f.ts": "export function f() {\n  return 2;\n}\n",
  });

  const accented = sarhad(repo, { args: ["split", "review", "--max-tokens", "500", "--out", "ø"] });
  assert.equal(accented.status, 2, accented.stderr);
  assert.equal(accented.stdout, "");
  assert.equal(readFileSync(join(repo, "ø/chunk-01.md"), "utf8"), "# my notes\n");
  assert.equal(readFileSync(join(repo, "ø/chunk-07.md"), "utf8"), "# my other notes\n");

  const edited = repoWith({
    "ø/chunk-05.md": "# my notes, five\n",
    "f.ts": "export function f() {\n  return 1;\n}\n",
  });
  write(edited, {
    "ø/chunk-05.md": "# my notes, five, edited\n",
    "ø/chunk-01.md": "# left by an earlier run\n",
    "f.ts": "export function f() {\n  return 2;\n}\n",
  });
  const reviewed = reviewedFiles(edited, { args: ["--out", "ø"] });
  assert.ok(reviewed.has("ø/chunk-05.md"), "the modified tracked chunk file is reviewed");
  assert.equal(existsSync(join(edited, "ø/chunk-01.md")), true, "the run's chunk is written");
});

test("out: a path under a file or a dangling link as --out is refused in plain words", () => {
  const repo = repoWith({
    "f.ts": "export function f() {\n  return 1;\n}\n",
  });
  const nowhere = join(mkdtempSync(join(tmpdir(), "sarhad-nowhere-")), "gone");
  write(repo, {
    "f.ts": "export function f() {\n  return 2;\n}\n",
    "afile": "not a folder\n",
  });
  symlinkSync(nowhere, join(repo, "dangling"));

  const underFile = sarhad(repo, { args: ["split", "review", "--max-tokens", "500", "--out", "afile/sub"] });
  assert.equal(underFile.status, 2, underFile.stderr);
  assert.equal(underFile.stdout, "");
  assert.match(underFile.stderr, /--out afile\/sub: a parent of it is a file; give a folder/);
  assert.equal(existsSync(join(repo, "afile/sub")), false, "no folder is made under the file");

  const dangling = sarhad(repo, { args: ["split", "review", "--max-tokens", "500", "--out", "dangling"] });
  assert.equal(dangling.status, 2, dangling.stderr);
  assert.equal(dangling.stdout, "");
  assert.match(dangling.stderr, /--out dangling is a link to nothing; give a folder/);
  assert.equal(existsSync(nowhere), false, "nothing is made at the link's target");

  assert.doesNotMatch(underFile.stderr, /ENOTDIR|ENOENT/);
  assert.doesNotMatch(dangling.stderr, /ENOTDIR|ENOENT/);

  const fresh = sarhad(repo, { args: ["split", "review", "--max-tokens", "500", "--out", "docs/new"] });
  assert.equal(fresh.status, 0, fresh.stderr);
  assert.equal(existsSync(join(repo, "docs/new/chunk-01.md")), true, "a missing folder under a real folder is made and written");
});

test("out: a chunk-named link in --out is replaced, not written through", () => {
  const repo = repoWith({
    "notes.md": "KEEP\n",
    "f.ts": "export function f() {\n  return 1;\n}\n",
  });
  write(repo, {
    "f.ts": "export function f() {\n  return 2;\n}\n",
  });
  const out = mkdtempSync(join(tmpdir(), "sarhad-link-"));
  symlinkSync(join(repo, "notes.md"), join(out, "chunk-01.md"));

  const run = sarhad(repo, { args: ["split", "review", "--max-tokens", "500", "--out", out] });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(readFileSync(join(repo, "notes.md"), "utf8"), "KEEP\n", "the tracked file the link points at is unchanged");
  assert.equal(lstatSync(join(out, "chunk-01.md")).isSymbolicLink(), false, "the link is replaced by a regular chunk file");
  assert.match(readFileSync(join(out, "chunk-01.md"), "utf8"), /f\.ts/);
});

const CALLERS_FILES = {
  "src/git.ts": 'export function git(args: string[]): string {\n  return args.join(" ");\n}\n',
  "src/app.ts": 'import { git } from "./git.ts";\n\nexport function status(): string {\n  return git(["status"]);\n}\n',
  "src/other.ts": "export const unused = 1;\n",
};

interface CallersReport {
  symbol: string;
  chunks: { tokens: number; units: { file: string; tokens: number }[] }[];
}

test("callers: the report names the symbol, and both call sites share one chunk within budget", () => {
  const repo = repoWith(CALLERS_FILES);
  const run = sarhad(repo, { args: ["split", "callers", "--max-tokens", "2000", "--symbol", "src/git.ts::git", "--json"] });
  assert.equal(run.status, 0, run.stderr);
  const report: CallersReport = JSON.parse(run.stdout);
  assert.equal(report.symbol, "src/git.ts::git");
  assert.equal(report.chunks.length, 1, "two units under the budget make one chunk");
  assert.deepEqual(
    report.chunks[0].units.map((unit) => unit.tokens),
    [71, 76],
    "each unit carries its scope line's cost",
  );
});

test("callers: without --symbol, and with one that names no entity of its file, the run is refused", () => {
  const repo = repoWith(CALLERS_FILES);
  const noSymbol = sarhad(repo, { args: ["split", "callers", "--max-tokens", "2000"] });
  assert.equal(noSymbol.status, 2, noSymbol.stderr);
  assert.match(noSymbol.stderr, /split callers needs --symbol <file>::<name>/);

  const unknown = sarhad(repo, { args: ["split", "callers", "--max-tokens", "2000", "--symbol", "src/git.ts::nope"] });
  assert.equal(unknown.status, 2, unknown.stderr);
  assert.match(unknown.stderr, /--symbol src\/git\.ts::nope: src\/git\.ts has no top-level nope/);
});

test("callers: a symbol that nothing names, or no call site under --path, is not a --path miss unless a call site exists", () => {
  const repo = repoWith(CALLERS_FILES);
  const unused = sarhad(repo, { args: ["split", "callers", "--max-tokens", "2000", "--symbol", "src/other.ts::unused", "--path", "src/**", "--json"] });
  assert.equal(unused.status, 0, unused.stderr);
  assert.doesNotMatch(unused.stdout, /pathMatchedNone/);

  const missed = sarhad(repo, { args: ["split", "callers", "--max-tokens", "2000", "--symbol", "src/git.ts::git", "--path", "nomatch/**", "--json"] });
  assert.equal(missed.status, 0, missed.stderr);
  assert.match(missed.stdout, /"pathMatchedNone": true/);
});

test("implement: a repository with nothing to split and no --path is not reported as a --path miss", () => {
  const repo = repoWith({ "a.ts": "export const a = 1;\n" });
  const run = sarhad(repo, { args: ["split", "implement", "--max-tokens", "2000", "--json"] });
  assert.equal(run.status, 0, run.stderr);
  assert.doesNotMatch(run.stdout, /pathMatchedNone/);
});

test("conflict: a repository with no unmerged files has nothing to split", () => {
  const repo = repoWith({ "a.ts": "export const a = 1;\n" });
  const run = sarhad(repo, { args: ["split", "conflict", "--max-tokens", "500"] });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /nothing to split \(no unmerged files\)/);
});

test("callers: the split function refuses a run without --symbol, with the usage message", async () => {
  const repo = repoWith(CALLERS_FILES);
  const outcome = await split({ mode: "callers", repo, maxTokens: 2000, json: false, paths: [] }, { repo });
  assert.deepEqual(outcome, { exit: 2, stderr: "split callers needs --symbol <file>::<name>" });
});

test("callers: at 160 tokens the two call sites split into two chunks, and the total counts both", () => {
  const repo = repoWith(CALLERS_FILES);
  const run = sarhad(repo, { args: ["split", "callers", "--max-tokens", "160", "--symbol", "src/git.ts::git", "--json"] });
  assert.equal(run.status, 0, run.stderr);
  const report: CallersReport & { totalTokens: number } = JSON.parse(run.stdout);
  assert.deepEqual(report.chunks.map((chunk) => chunk.units.length), [1, 1]);
  assert.equal(report.totalTokens, 318);
});

test("implement: a repository with no code to split and no --path is not a --path miss", () => {
  const repo = repoWith({ "notes.txt": "just notes\n" });
  const run = sarhad(repo, { args: ["split", "implement", "--max-tokens", "2000", "--json"] });
  assert.equal(run.status, 0, run.stderr);
  assert.doesNotMatch(run.stdout, /pathMatchedNone/);
});
