import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { HELP, parseArgs, USAGE } from "../src/args.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const CLI = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
const sarhad = (args: string[], cwd?: string) => spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", cwd, timeout: 60_000 });
const git = (cwd: string, args: string[]) =>
  spawnSync("git", args, { cwd, encoding: "utf8", timeout: 60_000, env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } });
const tmp = () => mkdtempSync(join(tmpdir(), "sarhad-cli-"));
function gitDir(repo: string): string {
  return spawnSync("git", ["-C", repo, "rev-parse", "--absolute-git-dir"], { encoding: "utf8", timeout: 60_000 }).stdout.trim();
}
// The parts of a --json report that do not depend on timing.
interface Output { stdout: string }
function reportOf(run: Output): unknown[] {
  const report = JSON.parse(run.stdout);
  return [report.changes, report.apiChanges, report.newErrors, report.warnings];
}
const usageErr = (message: string, usage: string) => ({ ok: false, error: { message, usage } });

test("parseArgs: help and version win over everything else", () => {
  assert.deepEqual(parseArgs(["--help"]), { ok: true, cmd: { kind: "help" } });
  assert.deepEqual(parseArgs(["-h"]), { ok: true, cmd: { kind: "help" } });
  assert.deepEqual(parseArgs(["check", "--help"]), { ok: true, cmd: { kind: "help" } });
  assert.deepEqual(parseArgs(["--version"]), { ok: true, cmd: { kind: "version" } });
  assert.deepEqual(parseArgs(["bogus", "--version"]), { ok: true, cmd: { kind: "version" } });
});

test("parseArgs: usage errors name the problem and the usage line", () => {
  assert.deepEqual(parseArgs(["bogus"]), usageErr('unknown command "bogus"', USAGE.general));
  assert.deepEqual(parseArgs(["check", "--jsn"]), usageErr('unknown option "--jsn" for check', USAGE.check));
  assert.deepEqual(parseArgs(["start", "--json"]), usageErr('unknown option "--json" for start', USAGE.start));
  assert.deepEqual(parseArgs(["--jsn"]), usageErr('unknown option "--jsn"', USAGE.general));
  assert.deepEqual(parseArgs(["check", "a", "b"]), usageErr('check takes one <repo>; extra argument "b"', USAGE.check));
  assert.deepEqual(parseArgs(["--json"]), usageErr("no command given", USAGE.general));
  assert.deepEqual(parseArgs(["scopes", "--jsn"]), usageErr('unknown option "--jsn" for scopes', USAGE.scopes));
  assert.deepEqual(parseArgs(["--max-tokens", "2000", "--bogus", "split", "review"]), usageErr('unknown option "--bogus" for split', USAGE.split));
});

test("parseArgs: valid commands", () => {
  assert.deepEqual(parseArgs(["start"]), { ok: true, cmd: { kind: "start", repo: "." } });
  assert.deepEqual(parseArgs(["start", "r"]), { ok: true, cmd: { kind: "start", repo: "r" } });
  assert.deepEqual(parseArgs(["check"]), { ok: true, cmd: { kind: "check", repo: ".", json: false } });
  assert.deepEqual(parseArgs(["check", "r", "--json"]), { ok: true, cmd: { kind: "check", repo: "r", json: true } });
  assert.deepEqual(parseArgs(["check", "--json", "r"]), { ok: true, cmd: { kind: "check", repo: "r", json: true } });
  assert.deepEqual(parseArgs(["scopes"]), { ok: true, cmd: { kind: "scopes", repo: ".", json: false } });
  assert.deepEqual(parseArgs(["scopes", "r", "--json"]), { ok: true, cmd: { kind: "scopes", repo: "r", json: true } });
});

test("sarhad --help prints the help on stdout, exit 0", () => {
  const run = sarhad(["--help"]);
  assert.equal(run.status, 0);
  assert.equal(run.stdout, HELP);
  assert.equal(run.stderr, "");
  assert.match(HELP, /^usage: sarhad <command>/);
});

test("bare sarhad is a usage error: exit 2, nothing on stdout", () => {
  const run = sarhad([]);
  assert.equal(run.status, 2);
  assert.equal(run.stdout, "");
  assert.equal(run.stderr.split("\n")[0], "sarhad: no command given");
});

test("sarhad --version prints the package version", () => {
  const run = sarhad(["--version"]);
  assert.equal(run.status, 0);
  assert.match(run.stdout, /^sarhad \d+\.\d+\.\d+\n$/);
});

test("sarhad bogus: two stderr lines, empty stdout, exit 2, no stack", () => {
  const r = sarhad(["bogus"]);
  assert.equal(r.status, 2);
  assert.equal(r.stdout, "");
  const lines = r.stderr.trimEnd().split("\n");
  assert.deepEqual(lines, ['sarhad: unknown command "bogus"', USAGE.general]);
});

test("sarhad check on a missing path, a non-git folder, a repo without commits, and before start", () => {
  const dir = tmp();
  const missing = join(dir, "nope");
  const missingRun = sarhad(["check", missing]);
  assert.equal(missingRun.status, 2);
  assert.equal(missingRun.stderr.split("\n")[0], `sarhad: no such directory: ${missing}`);
  const file = join(dir, "file.txt");
  writeFileSync(file, "not a folder\n");
  assert.equal(sarhad(["start", file]).stderr.split("\n")[0], `sarhad: no such directory: ${file}`);

  const plain = join(dir, "plain");
  mkdirSync(plain);
  const plainRun = sarhad(["check", plain]);
  assert.equal(plainRun.status, 2);
  assert.equal(plainRun.stderr.split("\n")[0], `sarhad: ${plain} is not inside a git repository`);

  const empty = join(dir, "empty");
  mkdirSync(empty);
  git(empty, ["init", "-q"]);
  const emptyRun = sarhad(["check", empty]);
  assert.equal(emptyRun.status, 2);
  assert.equal(emptyRun.stderr.split("\n")[0], `sarhad: ${empty} has no commits; make the first commit, then run sarhad start`);

  const committed = join(dir, "committed");
  mkdirSync(committed);
  git(committed, ["init", "-q"]);
  writeFileSync(join(committed, "a.ts"), "export const a = 1\n");
  git(committed, ["add", "a.ts"]);
  git(committed, ["commit", "-qm", "init"]);
  const beforeStart = sarhad(["check", committed]);
  assert.equal(beforeStart.status, 2);
  assert.equal(beforeStart.stderr.split("\n")[0], `sarhad: no base for ${committed}; run 'sarhad start ${committed}' first`);

  for (const run of [missingRun, plainRun, emptyRun, beforeStart]) assert.doesNotMatch(run.stderr, /^\s+at /m);
});

test("sarhad start then check: clean report, then CREEP with exit 1", () => {
  const repo = tmp();
  git(repo, ["init", "-q"]);
  writeFileSync(join(repo, "a.ts"), "export const a = 1\n");
  git(repo, ["add", "a.ts"]);
  git(repo, ["commit", "-qm", "init"]);

  const started = sarhad(["start", repo]);
  assert.equal(started.status, 0);
  assert.match(started.stdout.trimEnd().split("\n").at(-1) ?? "", /^base [0-9a-f]{12} recorded for .+; run 'sarhad check .+' after the agents' edits$/);

  const clean = sarhad(["check", repo]);
  assert.equal(clean.status, 0);
  assert.match(clean.stdout.trimEnd().split("\n").at(-1) ?? "", /^result: clean; no changes since base [0-9a-f]{12}$/);

  writeFileSync(join(repo, "b.ts"), "export const b = 2\n");
  const creep = sarhad(["check", repo]);
  assert.equal(creep.status, 1);
  assert.equal(creep.stdout.trimEnd().split("\n").at(-1), "result: 1 CREEP, 0 new errors");
});

test("a parse error that is not an unknown option is reported with the command's usage", () => {
  assert.deepEqual(parseArgs(["check", "--json=1"]), usageErr("Option '--json' does not take an argument", USAGE.check));
});

test("a git failure prints git's first stderr line once, exit 2", () => {
  const repo = tmp();
  git(repo, ["init", "-q"]);
  writeFileSync(join(repo, "a.ts"), "export const a = 1\n");
  git(repo, ["add", "a.ts"]);
  git(repo, ["commit", "-qm", "init"]);
  assert.equal(sarhad(["start", repo]).status, 0);
  const stateDirFile = spawnSync("git", ["-C", repo, "rev-parse", "--absolute-git-dir"], { encoding: "utf8", timeout: 60_000 }).stdout.trim();
  writeFileSync(join(stateDirFile, "sarhad", "base"), "0123456789abcdef0123456789abcdef01234567\n");
  const failed = sarhad(["check", repo]);
  assert.equal(failed.status, 2);
  assert.equal(failed.stderr.trimEnd().split("\n").length, 1);
  assert.match(failed.stderr, /^sarhad: fatal: /);
});

test("a clean check that lists changes says so, exit 0", () => {
  const repo = tmp();
  git(repo, ["init", "-q"]);
  writeFileSync(join(repo, "a.ts"), "export const a = 1\n");
  git(repo, ["add", "a.ts"]);
  git(repo, ["commit", "-qm", "init"]);
  mkdirSync(join(repo, ".scopes"));
  writeFileSync(join(repo, ".scopes", "agent.yaml"), "a.ts: any\n");
  assert.equal(sarhad(["start", repo]).status, 0);
  writeFileSync(join(repo, "a.ts"), "export const a = 2\n");
  const scoped = sarhad(["check", repo]);
  assert.equal(scoped.status, 0);
  assert.match(scoped.stdout.trimEnd().split("\n").at(-1) ?? "", /^result: clean; 1 change since base [0-9a-f]{12}$/);
});

test("check rebuilds a missing base snapshot in a worktree and reports the same", () => {
  const repo = tmp();
  git(repo, ["init", "-q"]);
  // a.ts types come from node_modules, so the rebuilt base only matches if node_modules is linked into the worktree.
  mkdirSync(join(repo, "node_modules", "pkg"), { recursive: true });
  writeFileSync(join(repo, "node_modules", "pkg", "package.json"), '{ "name": "pkg", "types": "index.d.ts" }\n');
  writeFileSync(join(repo, "node_modules", "pkg", "index.d.ts"), "export declare const x: number;\n");
  writeFileSync(join(repo, "a.ts"), 'import { x } from "pkg";\nexport function a() { return x; }\n');
  writeFileSync(join(repo, "tsconfig.json"), "{}\n");
  writeFileSync(join(repo, ".gitignore"), "node_modules\n");
  git(repo, ["add", "a.ts", "tsconfig.json", ".gitignore"]);
  git(repo, ["commit", "-qm", "init"]);
  assert.equal(sarhad(["start", repo]).status, 0);
  writeFileSync(join(repo, "b.ts"), "export const b = 2\n");
  const state = join(gitDir(repo), "sarhad");
  const cachedRun = sarhad(["check", repo, "--json"]);
  rmSync(join(state, "cache", readFileSync(join(state, "base"), "utf8").trim(), "tsc.json"));
  const rebuilt = sarhad(["check", repo, "--json"]);
  assert.equal(rebuilt.status, 1);
  assert.equal(rebuilt.status, cachedRun.status);
  assert.deepEqual(reportOf(rebuilt), reportOf(cachedRun));
});

test("SARHAD_DEBUG=1 adds the stack to a failure", () => {
  const dir = tmp();
  const missing = join(dir, "nope");
  const debugRun = spawnSync(process.execPath, [CLI, "check", missing], { encoding: "utf8", timeout: 60_000, env: { ...process.env, SARHAD_DEBUG: "1" } });
  assert.equal(debugRun.status, 2);
  assert.match(debugRun.stderr, /^\s+at /m);
  const quiet = sarhad(["check", missing]);
  assert.doesNotMatch(quiet.stderr, /^\s+at /m);
});

test("start twice records the same base, and a check after the second start is clean", () => {
  const repo = tmp();
  git(repo, ["init", "-q"]);
  writeFileSync(join(repo, "a.ts"), "export const a = 1\n");
  git(repo, ["add", "a.ts"]);
  git(repo, ["commit", "-qm", "init"]);
  assert.equal(sarhad(["start", repo]).status, 0);
  const base = readFileSync(join(gitDir(repo), "sarhad", "base"), "utf8");
  assert.equal(sarhad(["start", repo]).status, 0);
  assert.equal(readFileSync(join(gitDir(repo), "sarhad", "base"), "utf8"), base);
  const clean = sarhad(["check", repo]);
  assert.equal(clean.status, 0);
  assert.match(clean.stdout.trimEnd().split("\n").at(-1) ?? "", /^result: clean; no changes since base [0-9a-f]{12}$/);
});

test("start on a dirty tree leaves HEAD, index, stash and the working tree as they were", () => {
  const repo = tmp();
  git(repo, ["init", "-q"]);
  writeFileSync(join(repo, "a.ts"), "export const a = 1\n");
  git(repo, ["add", "a.ts"]);
  git(repo, ["commit", "-qm", "init"]);
  writeFileSync(join(repo, "a.ts"), "export const a = 2\n");
  git(repo, ["stash", "push", "-q", "-m", "earlier"]);
  writeFileSync(join(repo, "a.ts"), "export const a = 3\n");
  git(repo, ["add", "a.ts"]);
  writeFileSync(join(repo, "a.ts"), "export const a = 4\n");
  writeFileSync(join(repo, "untracked.ts"), "export const u = 1\n");
  function state(): string[] {
    return [
      git(repo, ["rev-parse", "HEAD"]).stdout,
      git(repo, ["diff", "--cached"]).stdout,
      git(repo, ["stash", "list"]).stdout,
      git(repo, ["status", "--porcelain"]).stdout,
      readFileSync(join(repo, "a.ts"), "utf8"),
    ];
  }
  const before = state();
  assert.equal(sarhad(["start", repo]).status, 0);
  assert.deepEqual(state(), before);
});

test("a repeated start on a dirty tree records the same base, even a second later", () => {
  const repo = tmp();
  git(repo, ["init", "-q"]);
  writeFileSync(join(repo, "a.ts"), "export const a = 1\n");
  git(repo, ["add", "a.ts"]);
  git(repo, ["commit", "-qm", "init"]);
  writeFileSync(join(repo, "a.ts"), "export const a = 2\n");
  assert.equal(sarhad(["start", repo]).status, 0);
  const first = readFileSync(join(gitDir(repo), "sarhad", "base"), "utf8");
  // The snapshot commit used to carry the current time, so a later start got a new sha.
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1100);
  assert.equal(sarhad(["start", repo]).status, 0);
  assert.equal(readFileSync(join(gitDir(repo), "sarhad", "base"), "utf8"), first);
});

test("check rebuilds a missing base snapshot in a repo without node_modules and reports the same", () => {
  const repo = tmp();
  git(repo, ["init", "-q"]);
  writeFileSync(join(repo, "a.ts"), "export const a = 1\n");
  writeFileSync(join(repo, "tsconfig.json"), "{}\n");
  git(repo, ["add", "a.ts", "tsconfig.json"]);
  git(repo, ["commit", "-qm", "init"]);
  assert.equal(sarhad(["start", repo]).status, 0);
  writeFileSync(join(repo, "b.ts"), "export const b = 2\n");
  const state = join(gitDir(repo), "sarhad");
  const cachedRun = sarhad(["check", repo, "--json"]);
  rmSync(join(state, "cache", readFileSync(join(state, "base"), "utf8").trim(), "tsc.json"));
  const rebuilt = sarhad(["check", repo, "--json"]);
  assert.equal(rebuilt.status, 1);
  assert.deepEqual(reportOf(rebuilt), reportOf(cachedRun));
});

test("a failed start keeps the recorded base: check still reports the edits since it", () => {
  const repo = tmp();
  git(repo, ["init", "-q"]);
  writeFileSync(join(repo, "tsconfig.json"), JSON.stringify({ compilerOptions: { strict: true, target: "es2022", module: "nodenext" }, include: ["src"] }));
  mkdirSync(join(repo, "src"));
  writeFileSync(join(repo, "src/a.ts"), "export const a = 1;\n");
  git(repo, ["add", "."]);
  git(repo, ["commit", "-q", "-m", "init"]);
  assert.equal(sarhad(["start", repo]).status, 0);
  writeFileSync(join(repo, "src/a.ts"), "export const a = 1;\nexport const g = 2;\n");
  // Commit first: with HEAD unmoved, start would refuse before tsc runs.
  git(repo, ["add", "."]);
  git(repo, ["commit", "-q", "-m", "edit a"]);
  // tsc is missing, so the start's snapshot fails with exit 2.
  const broken = spawnSync(process.execPath, [CLI, "start", repo], { encoding: "utf8", timeout: 60_000, env: { ...process.env, SWARM_TSC: "/nonexistent/tsc" } });
  assert.doesNotMatch(broken.stderr, /working tree changed/, "the tsc path is reached, not the HEAD-unmoved refusal");
  assert.equal(broken.status, 2);
  const run = sarhad(["check", repo, "--json"]);
  assert.equal(run.status, 1);
  const report = JSON.parse(run.stdout);
  assert.ok(report.changes.some((c: { path: string }) => c.path === "g"), "the edit since the good base is reported");
  rmSync(repo, { recursive: true, force: true });
});

test("a start after a failed start, with tsc restored, records the new base and check reports clean", () => {
  const repo = tmp();
  git(repo, ["init", "-q"]);
  writeFileSync(join(repo, "tsconfig.json"), JSON.stringify({ compilerOptions: { strict: true, target: "es2022", module: "nodenext" }, include: ["src"] }));
  mkdirSync(join(repo, "src"));
  writeFileSync(join(repo, "src/a.ts"), "export const a = 1;\n");
  git(repo, ["add", "."]);
  git(repo, ["commit", "-q", "-m", "init"]);
  assert.equal(sarhad(["start", repo]).status, 0);
  writeFileSync(join(repo, "src/a.ts"), "export const a = 1;\nexport const g = 2;\n");
  git(repo, ["add", "."]);
  git(repo, ["commit", "-q", "-m", "edit a"]);
  const broken = spawnSync(process.execPath, [CLI, "start", repo], { encoding: "utf8", timeout: 60_000, env: { ...process.env, SWARM_TSC: "/nonexistent/tsc" } });
  assert.doesNotMatch(broken.stderr, /working tree changed/, "the tsc path is reached, not the HEAD-unmoved refusal");
  assert.equal(broken.status, 2);
  assert.equal(sarhad(["start", repo]).status, 0);
  const run = sarhad(["check", repo, "--json"]);
  assert.equal(run.status, 0);
  assert.equal(JSON.parse(run.stdout).changes.length, 0);
  rmSync(repo, { recursive: true, force: true });
});

test("a start whose tsc hangs is stopped at the timeout, fails, and keeps the recorded base", () => {
  const repo = tmp();
  const fake = join(tmp(), "tsc");
  writeFileSync(fake, "#!/bin/sh\nexec sleep 30\n");
  chmodSync(fake, 0o755);
  git(repo, ["init", "-q"]);
  writeFileSync(join(repo, "tsconfig.json"), JSON.stringify({ compilerOptions: { strict: true, target: "es2022", module: "nodenext" }, include: ["src"] }));
  mkdirSync(join(repo, "src"));
  writeFileSync(join(repo, "src/a.ts"), "export const a = 1;\n");
  git(repo, ["add", "."]);
  git(repo, ["commit", "-q", "-m", "init"]);
  assert.equal(sarhad(["start", repo]).status, 0);
  writeFileSync(join(repo, "src/a.ts"), "export const a = 1;\nexport const g = 2;\n");
  git(repo, ["add", "."]);
  git(repo, ["commit", "-q", "-m", "edit a"]);
  const hung = spawnSync(process.execPath, [CLI, "start", repo], { encoding: "utf8", timeout: 60_000, env: { ...process.env, SWARM_TSC: fake, SWARM_TSC_TIMEOUT_MS: "500" } });
  assert.doesNotMatch(hung.stderr, /working tree changed/, "the timeout path is reached, not the HEAD-unmoved refusal");
  assert.equal(hung.status, 2);
  const run = sarhad(["check", repo, "--json"]);
  assert.equal(run.status, 1);
  const report = JSON.parse(run.stdout);
  assert.ok(report.changes.some((c: { path: string }) => c.path === "g"), "the edit since the good base is reported");
  rmSync(repo, { recursive: true, force: true });
});

// A start whose tsc dies (killed, or exits with no diagnostics) must fail and keep the old base.
for (const [name, script] of [
  ["is killed by a signal after a partial diagnostic", "#!/bin/sh\necho 'a.ts(1,1): error TS1: partial'\nkill -KILL $$\n"],
  ["exits 7 with no diagnostics", "#!/bin/sh\necho 'internal failure' >&2\nexit 7\n"],
] as const) {
  test(`a start whose tsc is ${name} fails and keeps the recorded base`, () => {
    const repo = tmp();
    const fake = join(tmp(), "tsc");
    writeFileSync(fake, script);
    chmodSync(fake, 0o755);
    git(repo, ["init", "-q"]);
    writeFileSync(join(repo, "tsconfig.json"), JSON.stringify({ compilerOptions: { strict: true, target: "es2022", module: "nodenext" }, include: ["src"] }));
    mkdirSync(join(repo, "src"));
    writeFileSync(join(repo, "src/a.ts"), "export const a = 1;\n");
    git(repo, ["add", "."]);
    git(repo, ["commit", "-q", "-m", "init"]);
    assert.equal(sarhad(["start", repo]).status, 0);
    writeFileSync(join(repo, "src/a.ts"), "export const a = 1;\nexport const g = 2;\n");
    git(repo, ["add", "."]);
    git(repo, ["commit", "-q", "-m", "edit a"]);
    const broken = spawnSync(process.execPath, [CLI, "start", repo], { encoding: "utf8", timeout: 60_000, env: { ...process.env, SWARM_TSC: fake } });
    assert.doesNotMatch(broken.stderr, /working tree changed/, "the tsc path is reached, not the HEAD-unmoved refusal");
    assert.equal(broken.status, 2);
    const run = sarhad(["check", repo, "--json"]);
    assert.equal(run.status, 1);
    const report = JSON.parse(run.stdout);
    assert.ok(report.changes.some((c: { path: string }) => c.path === "g"), "the edit since the good base is reported");
    rmSync(repo, { recursive: true, force: true });
  });
}
