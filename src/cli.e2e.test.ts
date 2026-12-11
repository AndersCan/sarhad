// Re-running start on the same base after fixing a broken scope file: the unparseable record is replaced, so check runs.
import { after, test } from "node:test";
import { dirname, join } from "node:path";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";

const CLI = fileURLToPath(new URL("./cli.ts", import.meta.url));
const dirs: string[] = [];
after(() => { for (const dir of dirs) rmSync(dir, { recursive: true, force: true }); });

function cli(args: string[]) {
  return spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", timeout: 60_000 });
}

interface GitOptions { args: string[] }

function git(dir: string, options: GitOptions): void {
  const result = spawnSync("git", options.args, { cwd: dir, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
}

interface GitCaptureOptions { dir: string; args: string[] }
function gitOut(options: GitCaptureOptions): string {
  const result = spawnSync("git", ["-C", options.dir, ...options.args], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

function write(dir: string, files: Record<string, string>): void {
  for (const file of Object.keys(files)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), files[file]);
  }
}

test("sarhad#188: start on scope files that do not parse exits 2 and records nothing, so no edits go unchecked", () => {
  const dir = mkdtempSync(join(tmpdir(), "sarhad-scope-record-"));
  dirs.push(dir);
  mkdirSync(join(dir, ".scopes"));
  writeFileSync(join(dir, ".scopes", "agentA.yaml"), "a.ts: [\n");
  writeFileSync(join(dir, "a.ts"), "export const a = 1;\n");
  git(dir, { args: ["init", "-q"] });
  git(dir, { args: ["config", "user.email", "t@x"] });
  git(dir, { args: ["config", "user.name", "t"] });
  git(dir, { args: ["add", "-A"] });
  git(dir, { args: ["commit", "-qm", "base"] });

  const started = cli(["start", dir]);
  assert.equal(started.status, 2, started.stdout);
  assert.match(started.stderr, /^sarhad: scopes do not read: [\s\S]*; fix \.scopes, then run 'sarhad start .+' again$/m);
  assert.equal(existsSync(join(dir, ".git", "sarhad", "base")), false);
  const checked = cli(["check", dir]);
  assert.equal(checked.status, 2, checked.stdout);
});

test("sarhad: start with an unreadable scope entry exits 2 and records nothing; once it reads, start and check pass", () => {
  const dir = mkdtempSync(join(tmpdir(), "sarhad-scope-unreadable-"));
  dirs.push(dir);
  mkdirSync(join(dir, ".scopes", "broken.yaml"), { recursive: true });
  writeFileSync(join(dir, ".scopes", "ok.yaml"), "a.ts: any\n");
  writeFileSync(join(dir, "a.ts"), "export const a = 1;\n");
  git(dir, { args: ["init", "-q"] });
  git(dir, { args: ["config", "user.email", "t@x"] });
  git(dir, { args: ["config", "user.name", "t"] });
  git(dir, { args: ["add", "-A"] });
  git(dir, { args: ["commit", "-qm", "base"] });

  const started = cli(["start", dir]);
  assert.equal(started.status, 2, started.stderr || started.stdout);
  assert.match(started.stderr, /^sarhad: scopes do not read: /);
  assert.equal(existsSync(join(dir, ".git", "sarhad", "base")), false);

  rmSync(join(dir, ".scopes", "broken.yaml"), { recursive: true });
  writeFileSync(join(dir, ".scopes", "broken.yaml"), "b.ts: any\n");
  writeFileSync(join(dir, "b.ts"), "export const b = 1;\n");
  git(dir, { args: ["add", "-A"] });
  git(dir, { args: ["commit", "-qm", "scopes"] });
  const restarted = cli(["start", dir]);
  assert.equal(restarted.status, 0, restarted.stderr || restarted.stdout);
  const base = readFileSync(join(dir, ".git", "sarhad", "base"), "utf8").trim();
  const cacheRoot = join(dir, ".git", "sarhad", "cache");
  const cacheDir = readdirSync(cacheRoot).find((name) => name.startsWith(`${base}-`));
  assert.ok(cacheDir, "no cache directory for the new base");
  const record = JSON.parse(readFileSync(join(cacheRoot, cacheDir, "scopes.json"), "utf8"));
  assert.equal(record.files["broken.yaml"], "b.ts: any\n");
  const rechecked = cli(["check", dir]);
  assert.equal(rechecked.status, 0, rechecked.stderr || rechecked.stdout);
});

test("review-1: start replaces a scope record that is not JSON", () => {
  const dir = mkdtempSync(join(tmpdir(), "sarhad-review-1-"));
  dirs.push(dir);
  mkdirSync(join(dir, ".scopes"));
  writeFileSync(join(dir, ".scopes", "agentA.yaml"), "a.ts: any\n");
  writeFileSync(join(dir, "a.ts"), "export const a = 1;\n");
  git(dir, { args: ["init", "-q"] });
  git(dir, { args: ["config", "user.email", "t@x"] });
  git(dir, { args: ["config", "user.name", "t"] });
  git(dir, { args: ["add", "-A"] });
  git(dir, { args: ["commit", "-qm", "base"] });

  assert.equal(cli(["start", dir]).status, 0);
  const cacheDir = join(dir, ".git", "sarhad", "cache");
  const [base] = readdirSync(cacheDir);
  const record = join(cacheDir, base, "scopes.json");
  writeFileSync(record, "not json{");

  const restarted = cli(["start", dir]);
  assert.equal(restarted.status, 0, restarted.stderr);
});

test("start after a commit with a clean tree re-baselines even when the recorded base was pruned", () => {
  const dir = mkdtempSync(join(tmpdir(), "sarhad-start-"));
  dirs.push(dir);
  write(dir, { "src/a.ts": "export const a = 1;\n", "src/b.ts": "export const b = 1;\n", ".scopes/g.yaml": "src/a.ts: any\nsrc/b.ts: any\n" });
  for (const args of [["init", "-q"], ["config", "user.email", "t@x"], ["config", "user.name", "t"], ["add", "-A"], ["commit", "-qm", "base"]]) gitOut({ dir, args });
  write(dir, { "src/b.ts": "export const b = 2;\n" });
  assert.equal(cli(["start", dir]).status, 0);
  const gitDir = gitOut({ dir, args: ["rev-parse", "--absolute-git-dir"] });
  const baseFile = join(gitDir, "sarhad", "base");
  const recorded = readFileSync(baseFile, "utf8").trim();
  gitOut({ dir, args: ["add", "-A"] });
  gitOut({ dir, args: ["commit", "-qm", "commit b edit"] });
  gitOut({ dir, args: ["gc", "--prune=now", "-q"] });
  assert.notEqual(spawnSync("git", ["-C", dir, "cat-file", "-e", recorded], { encoding: "utf8" }).status, 0);
  const restarted = cli(["start", dir]);
  assert.equal(restarted.status, 0, restarted.stderr);
  const head = gitOut({ dir, args: ["rev-parse", "HEAD"] });
  assert.equal(readFileSync(baseFile, "utf8").trim(), head);
});

interface DiscardOptions { stderr: string }
function runDiscardThenStart(dir: string, options: DiscardOptions): void {
  const discard = /^discard with: (.+)$/m.exec(options.stderr);
  assert.ok(discard, options.stderr);
  const discarded = spawnSync("sh", ["-c", discard[1]], { encoding: "utf8" });
  assert.equal(discarded.status, 0, discarded.stderr);
  const restarted = cli(["start", dir]);
  assert.equal(restarted.status, 0, restarted.stderr);
}

interface RepoOptions { files: Record<string, string> }
function committedRepo(options: RepoOptions): string {
  const dir = mkdtempSync(join(tmpdir(), "sarhad-start-"));
  dirs.push(dir);
  write(dir, options.files);
  for (const args of [["init", "-q"], ["config", "user.email", "t@x"], ["config", "user.name", "t"], ["add", "-A"], ["commit", "-qm", "base"]]) gitOut({ dir, args });
  return dir;
}

test("start refusal names an edited and an untracked file, and its discard command clears only them", () => {
  const dir = committedRepo({ files: { "src/a.ts": "export const a = 1;\n", "notes.txt": "kept\n", ".scopes/g.yaml": "src/a.ts: any\nsrc/new.ts: any\n" } });
  assert.equal(cli(["start", dir]).status, 0);
  write(dir, { "src/a.ts": "export const a = 2;\n", "src/new.ts": "export const n = 1;\n", "notes.txt": "kept\n" });
  const refused = cli(["start", dir]);
  assert.equal(refused.status, 2);
  assert.match(refused.stderr, /^changed: src\/a\.ts, src\/new\.ts$/m);
  assert.match(refused.stderr, /^discard with: git --literal-pathspecs -C \S+ checkout \w+ -- src\/a\.ts && git --literal-pathspecs -C \S+ rm -q --cached --ignore-unmatch -- src\/new\.ts && git --literal-pathspecs -C \S+ clean -q -f -- src\/new\.ts && git --literal-pathspecs -C \S+ reset -q -- src\/a\.ts src\/new\.ts$/m);
  runDiscardThenStart(dir, { stderr: refused.stderr });
  assert.equal(readFileSync(join(dir, "src/a.ts"), "utf8"), "export const a = 1;\n");
  assert.equal(existsSync(join(dir, "src/new.ts")), false);
  assert.equal(readFileSync(join(dir, "notes.txt"), "utf8"), "kept\n");
});

test("start refusal with only tracked edits shows no remove step", () => {
  const dir = committedRepo({ files: { "src/a.ts": "export const a = 1;\n", ".scopes/g.yaml": "src/a.ts: any\n" } });
  assert.equal(cli(["start", dir]).status, 0);
  write(dir, { "src/a.ts": "export const a = 2;\n" });
  const refused = cli(["start", dir]);
  assert.equal(refused.status, 2);
  assert.match(refused.stderr, /^discard with: git --literal-pathspecs -C \S+ checkout \w+ -- src\/a\.ts && git --literal-pathspecs -C \S+ reset -q -- src\/a\.ts$/m);
  runDiscardThenStart(dir, { stderr: refused.stderr });
});

test("start refusal with only an untracked file shows no checkout step", () => {
  const dir = committedRepo({ files: { "src/a.ts": "export const a = 1;\n", ".scopes/g.yaml": "src/a.ts: any\nsrc/new.ts: any\n" } });
  assert.equal(cli(["start", dir]).status, 0);
  write(dir, { "src/new.ts": "export const n = 1;\n" });
  const refused = cli(["start", dir]);
  assert.equal(refused.status, 2);
  assert.doesNotMatch(refused.stderr, /checkout/);
  runDiscardThenStart(dir, { stderr: refused.stderr });
  assert.equal(existsSync(join(dir, "src/new.ts")), false);
});

test("start refusal discard command quotes names, keeps globs literal, and clears staged, renamed and new files", () => {
  const dir = committedRepo({ files: { "src/a.ts": "export const a = 1;\n", "src/old.ts": "export const o = 1;\n", "tmpkeep.txt": "kept\n", ".scopes/g.yaml": "src/*.ts: any\n" } });
  assert.equal(cli(["start", dir]).status, 0);
  write(dir, { "src/my notes.ts": "export const m = 1;\n", "tmp*": "x\n", "src/it's.ts": "export const i = 1;\n", "src/staged.ts": "export const s = 1;\n" });
  gitOut({ dir, args: ["add", "src/staged.ts"] });
  gitOut({ dir, args: ["mv", "src/old.ts", "src/moved.ts"] });
  const refused = cli(["start", dir]);
  assert.equal(refused.status, 2);
  assert.match(refused.stderr, /'src\/my notes\.ts'/);
  runDiscardThenStart(dir, { stderr: refused.stderr });
  assert.equal(gitOut({ dir, args: ["status", "--porcelain"] }), "");
  assert.equal(readFileSync(join(dir, "tmpkeep.txt"), "utf8"), "kept\n");
  assert.equal(readFileSync(join(dir, "src/old.ts"), "utf8"), "export const o = 1;\n");
});

test("start refusal discard command restores a snapshot base, leaving the edits pending at start", () => {
  const dir = committedRepo({ files: { "src/a.ts": "export const a = 1;\n", ".scopes/g.yaml": "src/a.ts: any\n" } });
  write(dir, { "src/a.ts": "export const a = 2;\n" });
  assert.equal(cli(["start", dir]).status, 0);
  write(dir, { "src/a.ts": "export const a = 3;\n" });
  const refused = cli(["start", dir]);
  assert.equal(refused.status, 2);
  runDiscardThenStart(dir, { stderr: refused.stderr });
  assert.equal(readFileSync(join(dir, "src/a.ts"), "utf8"), "export const a = 2;\n");
  assert.equal(gitOut({ dir, args: ["diff", "--cached", "--name-only"] }), "");
});

test("start refusal for a repo in a subdirectory gives a discard command that works from anywhere", () => {
  const top = committedRepo({ files: { "pkg/src/a.ts": "export const a = 1;\n", "pkg/.scopes/g.yaml": "src/a.ts: any\nsrc/new.ts: any\n" } });
  const dir = join(top, "pkg");
  assert.equal(cli(["start", dir]).status, 0);
  write(dir, { "src/a.ts": "export const a = 2;\n", "src/new.ts": "export const n = 1;\n" });
  const refused = cli(["start", dir]);
  assert.equal(refused.status, 2);
  runDiscardThenStart(dir, { stderr: refused.stderr });
  assert.equal(gitOut({ dir: top, args: ["status", "--porcelain"] }), "");
});

test("start refuses when the recorded base was pruned and edits are pending", () => {
  const dir = committedRepo({ files: { "src/a.ts": "export const a = 1;\n", ".scopes/g.yaml": "src/a.ts: any\n" } });
  write(dir, { "src/a.ts": "export const a = 2;\n" });
  assert.equal(cli(["start", dir]).status, 0);
  gitOut({ dir, args: ["gc", "--prune=now", "-q"] });
  write(dir, { "src/a.ts": "export const a = 3;\n" });
  const refused = cli(["start", dir]);
  assert.equal(refused.status, 2);
  assert.match(refused.stderr, /cannot be read/);
});

test("rebase refusal for a snapshot base names steps that clear it, so following them lets rebase proceed", () => {
  const dir = mkdtempSync(join(tmpdir(), "sarhad-start-"));
  dirs.push(dir);
  write(dir, { "src/a.ts": "export const a = 1;\n", ".scopes/g.yaml": "src/a.ts: any\n" });
  for (const args of [["init", "-q"], ["config", "user.email", "t@x"], ["config", "user.name", "t"], ["add", "-A"], ["commit", "-qm", "base"]]) gitOut({ dir, args });
  const onto = gitOut({ dir, args: ["rev-parse", "HEAD"] });
  write(dir, { "src/a.ts": "export const a = 2;\n" });
  assert.equal(cli(["start", dir]).status, 0);
  const refused = cli(["rebase", onto, dir]);
  assert.equal(refused.status, 2);
  assert.match(refused.stderr, /holds edits that were not committed when start ran, and a rebase cannot carry them; /);
  const advice = /; (.+)$/m.exec(refused.stderr.trim());
  assert.ok(advice, refused.stderr);
  assert.match(advice[1], /commit the edits/);
  const start = /'(sarhad start [^']+)'/.exec(advice[1]);
  assert.ok(start, refused.stderr);
  gitOut({ dir, args: ["add", "-A"] });
  gitOut({ dir, args: ["commit", "-qm", "agent edits"] });
  const startArgs = start[1].split(" ").slice(1);
  const restarted = cli(startArgs);
  assert.equal(restarted.status, 0, restarted.stderr);
  const rebased = cli(["rebase", onto, dir]);
  assert.doesNotMatch(rebased.stderr, /holds edits/);
});

test("a plain move of a named entity inside one agent's edit list is clean; a list-form scope is refused by start", () => {
  const dir = mkdtempSync(join(tmpdir(), "sarhad-move-scope-"));
  dirs.push(dir);
  mkdirSync(join(dir, ".scopes"));
  mkdirSync(join(dir, "src"));
  writeFileSync(join(dir, ".scopes", "a.yaml"), "src/**:\n  edit: [b]\n");
  writeFileSync(join(dir, "src", "b.ts"), "export function b() { return 1; }\n");
  git(dir, { args: ["init", "-q"] });
  git(dir, { args: ["config", "user.email", "t@x"] });
  git(dir, { args: ["config", "user.name", "t"] });
  git(dir, { args: ["add", "-A"] });
  git(dir, { args: ["commit", "-qm", "base"] });

  assert.equal(cli(["start", dir]).status, 0);
  git(dir, { args: ["mv", "src/b.ts", "src/c.ts"] });
  const checked = cli(["check", dir]);
  assert.equal(checked.status, 0, checked.stdout + checked.stderr);
  assert.match(checked.stdout, /clean/);

  writeFileSync(join(dir, ".scopes", "a.yaml"), "src/**: [a]\n");
  const listed = cli(["start", dir]);
  assert.equal(listed.status, 2, listed.stdout);
  assert.match(listed.stderr, /scope "src\/\*\*" in \.scopes\/a\.yaml: a list is not any, append or a mapping with edit and add/);
});
