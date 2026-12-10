import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { HELP, parseArgs, USAGE } from "../src/args.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { QUERY_REVISION } from "../src/lang.ts";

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

test("a recorded base git cannot read prints one sarhad line naming it, exit 2", () => {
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
  assert.match(failed.stderr, /^sarhad: recorded base 0123456789ab cannot be read /);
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
  const base = readFileSync(join(state, "base"), "utf8").trim();
  rmSync(join(state, "cache", `${base}-${QUERY_REVISION}`, "tsc.root-paths.json"));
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
  const base = readFileSync(join(state, "base"), "utf8").trim();
  rmSync(join(state, "cache", `${base}-${QUERY_REVISION}`, "tsc.root-paths.json"));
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

test("parseArgs: rebase takes <onto> then an optional <repo>", () => {
  assert.deepEqual(parseArgs(["rebase", "main"]), { ok: true, cmd: { kind: "rebase", onto: "main", repo: "." } });
  assert.deepEqual(parseArgs(["rebase", "main", "r"]), { ok: true, cmd: { kind: "rebase", onto: "main", repo: "r" } });
  assert.deepEqual(parseArgs(["rebase"]), usageErr("rebase needs <onto>: the commit the branch was rebased onto", USAGE.rebase));
  assert.deepEqual(parseArgs(["rebase", "main", "r", "x"]), usageErr('rebase takes one <repo>; extra argument "x"', USAGE.rebase));
  assert.deepEqual(parseArgs(["rebase", "main", "--json"]), usageErr('unknown option "--json" for rebase', USAGE.rebase));
  assert.deepEqual(parseArgs(["rebase", "main", "--max-tokens", "9"]), usageErr('unknown option "--max-tokens" for rebase', USAGE.rebase));
});

/** main gets b.ts after start, while the agent edits a() and also adds c.ts that no scope claims; the branch is then rebased onto main. */
function rebasedRepo(): string {
  const repo = tmp();
  git(repo, ["init", "-q", "-b", "main"]);
  writeFileSync(join(repo, "a.ts"), "export function a() { return 1 }\n");
  mkdirSync(join(repo, ".scopes"));
  writeFileSync(join(repo, ".scopes/w.yaml"), "a.ts:\n  edit: [a]\n");
  git(repo, ["add", "-A"]);
  git(repo, ["commit", "-qm", "init"]);
  git(repo, ["checkout", "-qb", "feat"]);
  assert.equal(sarhad(["start", repo]).status, 0);
  writeFileSync(join(repo, "a.ts"), "export function a() { return 2 }\n");
  writeFileSync(join(repo, "c.ts"), "export const c = 3\n");
  git(repo, ["add", "-A"]);
  git(repo, ["commit", "-qm", "agent"]);
  git(repo, ["checkout", "-q", "main"]);
  writeFileSync(join(repo, "b.ts"), "export const b = 2\n");
  git(repo, ["add", "b.ts"]);
  git(repo, ["commit", "-qm", "upstream"]);
  git(repo, ["checkout", "-q", "feat"]);
  git(repo, ["rebase", "-q", "main"]);
  return repo;
}

function creepPaths(run: Output): string[] {
  const report: { changes: { file: string; creep: boolean }[] } = JSON.parse(run.stdout);
  const files = new Set<string>();
  for (const change of report.changes) if (change.creep) files.add(change.file);
  return [...files].sort();
}

test("rebase moves the base onto the new upstream: its commits are not CREEP, the agent's still are", () => {
  const repo = rebasedRepo();
  assert.deepEqual(creepPaths(sarhad(["check", repo, "--json"])), ["b.ts", "c.ts"], "before: upstream's b.ts reads as the agent's");
  // A scope widened after start must not reach the moved base.
  writeFileSync(join(repo, ".scopes/w.yaml"), "a.ts:\n  edit: [a]\nc.ts: any\n");
  const moved = sarhad(["rebase", "main", repo]);
  assert.equal(moved.status, 0, moved.stderr);
  assert.match(moved.stdout.trimEnd().split("\n").at(-1) ?? "", /^base moved [0-9a-f]{12} -> [0-9a-f]{12} \(1 commits brought in\), scopes kept from [0-9a-f]{12}; run 'sarhad check .+'$/);
  const after = sarhad(["check", repo, "--json"]);
  assert.equal(after.status, 1);
  assert.deepEqual(creepPaths(after), ["c.ts"]);
  const again = sarhad(["rebase", "main", repo]);
  assert.equal(again.status, 0);
  assert.match(again.stdout, /^base [0-9a-f]{12} is already main; nothing to move\n$/);
});

test("rebase refuses a commit that is not past the base, or that HEAD is not on, and keeps the base", () => {
  const repo = rebasedRepo();
  const baseFile = join(gitDir(repo), "sarhad", "base");
  const base = readFileSync(baseFile, "utf8");
  const unknown = sarhad(["rebase", "nope", repo]);
  assert.equal(unknown.status, 2);
  assert.equal(unknown.stderr, "sarhad: nope names no commit\n");
  git(repo, ["checkout", "-q", "--orphan", "other"]);
  git(repo, ["commit", "-qm", "unrelated"]);
  git(repo, ["checkout", "-q", "feat"]);
  const sideways = sarhad(["rebase", "other", repo]);
  assert.equal(sideways.status, 2);
  assert.match(sideways.stderr, /^sarhad: other \([0-9a-f]{12}\) does not hold base [0-9a-f]{12}; the base only moves forward/);
  git(repo, ["checkout", "-q", "main"]);
  writeFileSync(join(repo, "d.ts"), "export const d = 4\n");
  git(repo, ["add", "d.ts"]);
  git(repo, ["commit", "-qm", "upstream again"]);
  git(repo, ["checkout", "-q", "feat"]);
  const notOn = sarhad(["rebase", "main", repo]);
  assert.equal(notOn.status, 2);
  assert.match(notOn.stderr, /^sarhad: HEAD is not on main \([0-9a-f]{12}\); run 'git rebase main' first\n$/);
  assert.equal(readFileSync(baseFile, "utf8"), base);
});

test("rebase refuses a base taken with uncommitted edits, and a repo with no base", () => {
  const repo = tmp();
  git(repo, ["init", "-q", "-b", "main"]);
  writeFileSync(join(repo, "a.ts"), "export const a = 1\n");
  git(repo, ["add", "a.ts"]);
  git(repo, ["commit", "-qm", "init"]);
  const none = sarhad(["rebase", "main", repo]);
  assert.equal(none.status, 2);
  assert.equal(none.stderr, `sarhad: no base for ${repo}; run 'sarhad start ${repo}' first\n`);
  writeFileSync(join(repo, "a.ts"), "export const a = 2\n");
  assert.equal(sarhad(["start", repo]).status, 0);
  const dirty = sarhad(["rebase", "main", repo]);
  assert.equal(dirty.status, 2);
  assert.match(dirty.stderr, /holds edits that were not committed when start ran, and a rebase cannot carry them; run 'sarhad check .+', commit the edits, then run 'sarhad start .+' again before rebasing\n$/);
});

test("after rebase, a compiler error the upstream commits brought in is the base's, not new", () => {
  const repo = tmp();
  git(repo, ["init", "-q", "-b", "main"]);
  const compilerOptions = { strict: true, target: "es2022", module: "nodenext", rootDir: "src" };
  writeFileSync(join(repo, "tsconfig.json"), JSON.stringify({ compilerOptions, include: ["src"] }));
  mkdirSync(join(repo, "src"));
  writeFileSync(join(repo, "src/a.ts"), "export const a: number = 1;\n");
  mkdirSync(join(repo, ".scopes"));
  writeFileSync(join(repo, ".scopes/w.yaml"), "src/a.ts: any\n");
  git(repo, ["add", "-A"]);
  git(repo, ["commit", "-qm", "init"]);
  git(repo, ["checkout", "-qb", "feat"]);
  assert.equal(sarhad(["start", repo]).status, 0);
  writeFileSync(join(repo, "src/a.ts"), "export const a: number = 2;\n");
  git(repo, ["commit", "-qam", "agent"]);
  git(repo, ["checkout", "-q", "main"]);
  writeFileSync(join(repo, "src/b.ts"), "export const b: number = \"x\";\n");
  git(repo, ["add", "src/b.ts"]);
  git(repo, ["commit", "-qm", "upstream"]);
  git(repo, ["checkout", "-q", "feat"]);
  git(repo, ["rebase", "-q", "main"]);
  const before = sarhad(["check", repo, "--json"]);
  assert.equal(JSON.parse(before.stdout).newErrors.length, 1, "before: upstream's error reads as new");
  const moved = sarhad(["rebase", "main", repo]);
  assert.equal(moved.status, 0, moved.stderr);
  assert.match(moved.stdout, /^tsc: new base has 1 errors, \d+ public declarations/m);
  const after = sarhad(["check", repo, "--json"]);
  assert.equal(after.status, 0, after.stdout);
  assert.deepEqual(JSON.parse(after.stdout).newErrors, []);
  assert.doesNotMatch(after.stderr, /no cached base/);
});

test("rebase refuses a base whose scopes were not recorded, and keeps the base", () => {
  const repo = rebasedRepo();
  const state = join(gitDir(repo), "sarhad");
  const base = readFileSync(join(state, "base"), "utf8").trim();
  const baseShort = base.slice(0, 12);
  rmSync(join(state, "cache", `${base}-${QUERY_REVISION}`, "scopes.json"));
  const refused = sarhad(["rebase", "main", repo]);
  assert.equal(refused.status, 2);
  assert.equal(refused.stderr, `sarhad: no scopes recorded for base ${baseShort}; run 'sarhad start ${repo}' again\n`);
  assert.equal(readFileSync(join(state, "base"), "utf8").trim(), base);
});

test("rebase onto a commit without the start directory moves the base to an empty snapshot", () => {
  const repo = tmp();
  git(repo, ["init", "-q", "-b", "main"]);
  mkdirSync(join(repo, "sub"));
  writeFileSync(join(repo, "sub/a.ts"), "export const a = 1\n");
  git(repo, ["add", "-A"]);
  git(repo, ["commit", "-qm", "init"]);
  git(repo, ["checkout", "-qb", "feat"]);
  assert.equal(sarhad(["start", join(repo, "sub")]).status, 0);
  git(repo, ["checkout", "-q", "main"]);
  git(repo, ["rm", "-rq", "sub"]);
  git(repo, ["commit", "-qm", "drop sub"]);
  git(repo, ["checkout", "-q", "feat"]);
  writeFileSync(join(repo, "sub/b.ts"), "export const b = 2\n");
  writeFileSync(join(repo, "sub/tsconfig.json"), "{}\n");
  git(repo, ["add", "-A"]);
  git(repo, ["commit", "-qm", "agent"]);
  git(repo, ["rebase", "-q", "main"]);
  const moved = sarhad(["rebase", "main", join(repo, "sub")]);
  assert.equal(moved.status, 0, moved.stderr);
  assert.match(moved.stdout, / new base has 0 errors, 0 public declarations \(\d+ ms\)\n/);
});

test("rebase keeps the scopes recorded for the new base, not the ones of the old base", () => {
  const repo = tmp();
  git(repo, ["init", "-q", "-b", "main"]);
  writeFileSync(join(repo, "a.ts"), "export function a() { return 1 }\n");
  mkdirSync(join(repo, ".scopes"));
  writeFileSync(join(repo, ".scopes/w.yaml"), "a.ts:\n  edit: [a]\nc.ts: any\n");
  git(repo, ["add", "-A"]);
  git(repo, ["commit", "-qm", "init"]);
  writeFileSync(join(repo, ".scopes/w.yaml"), "a.ts:\n  edit: [a]\n");
  git(repo, ["add", "-A"]);
  git(repo, ["commit", "-qm", "narrow scopes"]);
  assert.equal(sarhad(["start", repo]).status, 0);
  git(repo, ["checkout", "-qb", "feat", "HEAD~1"]);
  assert.equal(sarhad(["start", repo]).status, 0);
  writeFileSync(join(repo, "a.ts"), "export function a() { return 2 }\n");
  writeFileSync(join(repo, "c.ts"), "export const c = 3\n");
  git(repo, ["add", "-A"]);
  git(repo, ["commit", "-qm", "agent"]);
  git(repo, ["rebase", "-q", "main"]);
  const moved = sarhad(["rebase", "main", repo]);
  assert.equal(moved.status, 0, moved.stderr);
  assert.deepEqual(creepPaths(sarhad(["check", repo, "--json"])), ["c.ts"]);
});
