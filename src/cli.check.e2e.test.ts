// One test per hand-tested edge case: a real git repo in a temp dir, `start`, an edit, `check --json`.
import { after, test } from "node:test";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { git as gitIn, snapshotCommit, stateDir } from "./git.ts";
import { QUERY_REVISION } from "./lang.ts";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";

const CLI = fileURLToPath(new URL("./cli.ts", import.meta.url));

type Row = {
  file: string; path: string; type: string; oldFile?: string; oldPath?: string;
  agents: string[]; why: string; creep: boolean; overlap: boolean; sig: boolean; api?: unknown;
  suspect?: string; linesAdded: number; linesRemoved: number;
};
type Report = { changes: Row[]; cosmetic: string[]; newErrors: unknown[]; warnings: string[]; exit: number };
type Checked = { report: Report; code: number; row: (key: string) => Row; exitIs: (exit: number) => void };
interface Edit { file: string; before: string; after: string }

const dirs: string[] = [];
after(() => { for (const dir of dirs) rmSync(dir, { recursive: true, force: true }); });

// The folder check passes git's own first line through; a missing git binary gets its message too.
test("a git failure in preflight prints git's own line, a missing git prints its error, exit 2", () => {
  const dir = mkdtempSync(join(tmpdir(), "sarhad-git-"));
  dirs.push(dir);
  const gitDirRun = spawnSync(process.execPath, [CLI, "check", dir], { encoding: "utf8", timeout: 60_000, env: { ...process.env, GIT_DIR: "/nonexistent/x" } });
  assert.equal(gitDirRun.status, 2);
  assert.equal(gitDirRun.stderr.split("\n")[0], "sarhad: git: fatal: not a git repository: '/nonexistent/x'");
  const noGit = spawnSync(process.execPath, [CLI, "check", dir], { encoding: "utf8", timeout: 60_000, env: { ...process.env, PATH: "/nonexistent" } });
  assert.equal(noGit.status, 2);
  assert.match(noGit.stderr, /^sarhad: git: /);
});

const BASE: Record<string, string> = {
  "tsconfig.json": `{ "compilerOptions": { "strict": true, "target": "es2022", "module": "nodenext", "declaration": true, "skipLibCheck": true }, "include": ["src"] }\n`,
  "src/a.ts": `import { x } from "./b.js";

export function foo(n: number): number {
  return n + x;
}

export class Box {
  size = 1;
  grow(): void {
    this.size++;
  }
}
`,
  "src/b.ts": "export const x = 1;\n",
  "README.md": "# notes\n",
};
const FOO = "export function foo(n: number): number {\n  return n + x;\n}\n";

/** Runs the CLI with args; output stays in memory so nothing lands in the repo. */
function cli(args: string[]) {
  return spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", timeout: 60_000 });
}

/** Base repo plus `.scopes/<agent>.yaml` files, committed. Returns its dir, not yet started. */
function init(scopes: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "sarhad-edge-"));
  dirs.push(dir);
  const scopeFiles: Record<string, string> = {};
  for (const agent of Object.keys(scopes)) scopeFiles[`.scopes/${agent}.yaml`] = scopes[agent];
  write(dir, { ...BASE, ...scopeFiles });
  for (const args of [["init", "-q"], ["config", "user.email", "t@x"], ["config", "user.name", "t"], ["add", "-A"], ["commit", "-qm", "base"]]) {
    const result = spawnSync("git", args, { cwd: dir, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
  }
  return dir;
}

/** init, then `sarhad start`. */
function repo(scopes: Record<string, string>): string {
  const dir = init(scopes);
  assert.equal(cli(["start", dir]).status, 0);
  return dir;
}

/** Writes files relative to dir, creating directories. */
function write(dir: string, files: Record<string, string>): void {
  for (const file of Object.keys(files)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), files[file]);
  }
}

/** Replaces the one occurrence of `before` in an existing file. */
function edit(dir: string, change: Edit): void {
  const text = readFileSync(join(dir, change.file), "utf8");
  assert.ok(text.includes(change.before), `${change.file} does not contain ${JSON.stringify(change.before)}`);
  writeFileSync(join(dir, change.file), text.replace(change.before, change.after));
}

/** Runs `check --json`; `row("file::path")` finds a row, failing with the rows that exist if it is absent. */
function check(dir: string): Checked {
  const result = cli(["check", dir, "--json"]);
  assert.ok(result.status === 0 || result.status === 1, `check exited ${result.status}: ${result.stderr}`);
  const report: Report = JSON.parse(result.stdout);
  function row(key: string): Row {
    let listed = "";
    for (const change of report.changes) {
      const name = `${change.file}::${change.path}`;
      if (name === key) return change;
      listed += ` ${name}`;
    }
    assert.fail(`no row ${key}; rows:${listed}`);
  }
  const code = result.status ?? -1;
  function exitIs(exit: number): void {
    assert.equal(code, exit);
    assert.equal(report.exit, exit);
    assert.equal(report.newErrors.length, 0);
  }
  return { report, code, row, exitIs };
}

test("untracked file under any: its new entity is the agent's, a stray file is CREEP", () => {
  const dir = repo({ n: "src/new/**: any\n" });
  write(dir, { "src/new/h.ts": "export function hello() { return 1; }\n", "src/c.ts": "export const y = 2;\n" });
  const checked = check(dir);
  const hello = checked.row("src/new/h.ts::hello");
  assert.equal(hello.type, "added");
  assert.deepEqual(hello.agents, ["n"]);
  assert.equal(hello.creep, false);
  assert.equal(checked.row("src/c.ts::y").creep, true);
  checked.exitIs(1);
});

test("scope glob src/**/util.ts claims src/util.ts and src/deep/util.ts, not src/my-util.ts", () => {
  const dir = repo({ g: "src/**/util.ts: any\n" });
  write(dir, {
    "src/util.ts": "export function u() { return 1; }\n",
    "src/deep/util.ts": "export function d() { return 2; }\n",
    "src/my-util.ts": "export function m() { return 3; }\n",
  });
  const checked = check(dir);
  assert.deepEqual(checked.row("src/util.ts::u").agents, ["g"]);
  assert.deepEqual(checked.row("src/deep/util.ts::d").agents, ["g"]);
  assert.equal(checked.row("src/deep/util.ts::d").creep, false);
  assert.equal(checked.row("src/my-util.ts::m").creep, true);
  assert.deepEqual(checked.row("src/my-util.ts::m").agents, []);
  checked.exitIs(1);
});

test("scope glob **/util.ts claims a root util.ts, not my-util.ts", () => {
  const dir = repo({ g: "'**/util.ts': any\n" });
  write(dir, {
    "util.ts": "export function u() { return 1; }\n",
    "my-util.ts": "export function m() { return 2; }\n",
  });
  const checked = check(dir);
  assert.deepEqual(checked.row("util.ts::u").agents, ["g"]);
  assert.equal(checked.row("util.ts::u").creep, false);
  assert.equal(checked.row("my-util.ts::m").creep, true);
  checked.exitIs(1);
});

test("scope glob src/*.ts claims src/a.ts, not src/deep/a.ts", () => {
  const dir = repo({ s: "src/*.ts: any\n" });
  write(dir, {
    "src/a.ts": "export function a() { return 1; }\n",
    "src/deep/a.ts": "export function d() { return 2; }\n",
  });
  const checked = check(dir);
  assert.deepEqual(checked.row("src/a.ts::a").agents, ["s"]);
  assert.equal(checked.row("src/deep/a.ts::d").creep, true);
  assert.deepEqual(checked.row("src/deep/a.ts::d").agents, []);
  checked.exitIs(1);
});

test("scope glob src/?.ts claims src/a.ts, not src/ab.ts", () => {
  const dir = repo({ q: "src/?.ts: any\n" });
  write(dir, {
    "src/a.ts": "export function a() { return 1; }\n",
    "src/ab.ts": "export function b() { return 2; }\n",
  });
  const checked = check(dir);
  assert.deepEqual(checked.row("src/a.ts::a").agents, ["q"]);
  assert.equal(checked.row("src/ab.ts::b").creep, true);
  checked.exitIs(1);
});

test("scope glob src/** ending in **/ claims every file under src, including src/a.ts", () => {
  const dir = repo({ t: "src/**/: any\n" });
  write(dir, {
    "src/a.ts": "export function a() { return 1; }\n",
    "src/deep/b.ts": "export function b() { return 2; }\n",
  });
  const checked = check(dir);
  assert.deepEqual(checked.row("src/a.ts::a").agents, ["t"]);
  assert.equal(checked.row("src/a.ts::a").creep, false);
  assert.deepEqual(checked.row("src/deep/b.ts::b").agents, ["t"]);
  assert.equal(checked.row("src/deep/b.ts::b").creep, false);
  checked.exitIs(0);
});

// ** glued to a name would claim src/abc/util.ts; the glob is refused, named, and check exits 2. start still records the base.
const GLUED_GLOBS: [yamlKey: string, glob: string][] = [
  ["'src/a**/util.ts'", "src/a**/util.ts"],
  ["'a**'", "a**"],
  ["'**a/b.ts'", "**a/b.ts"],
  ["'src/**/a**'", "src/**/a**"],
];
for (const [yamlKey, glob] of GLUED_GLOBS) {
  const message = `scope glob "${glob}" in .scopes/g.yaml: ** must be a whole path segment (use * inside a name)`;
  test(`scope glob ${glob} with ** glued to a name: start and scopes exit 2 naming it`, () => {
    const dir = init({ g: `${yamlKey}: any\n` });
    const started = cli(["start", dir]);
    assert.equal(started.status, 2, started.stderr);
    assert.ok(started.stderr.includes(`sarhad: scopes do not read: ${message}`), started.stderr);
    const listed = cli(["scopes", dir]);
    assert.equal(listed.status, 2, listed.stdout);
    assert.ok(listed.stderr.includes(`sarhad: ${message}`), listed.stderr);
  });
}

test("glued glob refused by start, then fixed: start records the base and check passes", () => {
  const dir = init({ g: "'src/a**/util.ts': any\n" });
  assert.equal(cli(["start", dir]).status, 2);
  write(dir, { ".scopes/g.yaml": "'src/a*/util.ts': any\n" });
  for (const args of [["add", "-A"], ["commit", "-qm", "fix scope"]]) assert.equal(spawnSync("git", args, { cwd: dir, encoding: "utf8" }).status, 0);
  const restarted = cli(["start", dir]);
  assert.equal(restarted.status, 0, restarted.stderr);
  const checked = cli(["check", dir]);
  assert.equal(checked.status, 0, checked.stderr);
});

test("rename in scope: one change, renamed, not CREEP", () => {
  const dir = repo({ r: "src/a.ts:\n  edit: [foo, bar]\n" });
  edit(dir, { file: "src/a.ts", before: "function foo", after: "function bar" });
  const checked = check(dir);
  assert.equal(checked.report.changes.length, 1);
  const bar = checked.row("src/a.ts::bar");
  assert.equal(bar.type, "renamed");
  assert.equal(bar.oldPath, "foo");
  assert.deepEqual(bar.agents, ["r"]);
  assert.equal(bar.creep, false);
  checked.exitIs(0);
});

test("sarhad#1828: a comment line added outside every entity is CREEP when no scope claims the file; a claiming scope takes it", () => {
  const dir = repo({ m: "src/other.ts: any\n" });
  edit(dir, { file: "src/a.ts", before: 'import { x } from "./b.js";\n', after: 'import { x } from "./b.js";\n// note\n' });
  const unclaimed = check(dir);
  assert.equal(unclaimed.row("src/a.ts::<file>").creep, true);
  unclaimed.exitIs(1);
  const claimed = repo({ m: "src/a.ts: any\n" });
  edit(claimed, { file: "src/a.ts", before: 'import { x } from "./b.js";\n', after: 'import { x } from "./b.js";\n// note\n' });
  const owned = check(claimed);
  assert.deepEqual(owned.row("src/a.ts::<file>").agents, ["m"]);
  assert.equal(owned.row("src/a.ts::<file>").creep, false);
});

test("move in scope: one change, moved from a.ts, not CREEP", () => {
  const dir = repo({ m: "src/a.ts:\n  edit: [foo]\nsrc/b.ts: append\n" });
  edit(dir, { file: "src/a.ts", before: FOO + "\n", after: "" });
  edit(dir, { file: "src/b.ts", before: "export const x = 1;\n", after: "export const x = 1;\n\n" + FOO });
  const checked = check(dir);
  assert.equal(checked.report.changes.length, 1);
  const moved = checked.row("src/b.ts::foo");
  assert.equal(moved.type, "moved");
  assert.equal(moved.oldFile, "src/a.ts");
  assert.deepEqual(moved.agents, ["m"]);
  assert.equal(moved.creep, false);
  checked.exitIs(0);
});

test("two scopes on one planned new file are an ERROR in check, exit 1, before and after the file is written", () => {
  const dir = repo({ p: "src/new.ts: any\n", q: "src/new.ts:\n  edit: [made]\n" });
  const before = cli(["check", dir]);
  assert.match(before.stdout, /^ERROR src\/new\.ts: /m);
  assert.match(before.stdout, /result: 0 CREEP, 0 new errors, 1 scope ERROR\n/);
  assert.equal(before.status, 1);
  write(dir, { "src/new.ts": "export const made = 1;\n" });
  for (const args of [["add", "-A"], ["commit", "-qm", "new file"]]) assert.equal(spawnSync("git", args, { cwd: dir, encoding: "utf8" }).status, 0);
  assert.equal(cli(["check", dir]).status, 1);
});

test("sarhad#197: check --json names the planned-file scope ERROR it exits 1 for", () => {
  const dir = repo({ p: "src/new.ts: any\n", q: "src/new.ts:\n  edit: [made]\n" });
  const result = cli(["check", dir, "--json"]);
  assert.equal(result.status, 1);
  const out: { scopeErrors: { file: string; message: string }[] } = JSON.parse(result.stdout);
  assert.deepEqual(out.scopeErrors.map((f) => `${f.file}: ${f.message}`), ["src/new.ts: p's any scope overlaps q's"]);
});

test("OVERLAP: two agents may edit the same entity, flagged but not a failure", () => {
  const dir = repo({
    p: "src/a.ts:\n  edit: [foo]\n",
    q: "src/a.ts:\n  edit: [foo]\n",
  });
  edit(dir, { file: "src/a.ts", before: "n + x", after: "n + x + 1" });
  const checked = check(dir);
  const foo = checked.row("src/a.ts::foo");
  assert.equal(foo.type, "modified");
  assert.deepEqual([...foo.agents].sort(), ["p", "q"]);
  assert.equal(foo.overlap, true);
  assert.match(cli(["check", dir]).stdout, /foo .* OVERLAP \(p, q\)\n/);
  assert.equal(foo.creep, false);
  checked.exitIs(0);
});

test("non-code file: an in-scope doc edit is the agent's, a new text file is CREEP", () => {
  const dir = repo({ d: "README.md: any\n" });
  edit(dir, { file: "README.md", before: "# notes\n", after: "# notes\nmore\n" });
  write(dir, { "notes.txt": "x\n" });
  const checked = check(dir);
  const readme = checked.row("README.md::<file>");
  assert.equal(readme.type, "modified");
  assert.deepEqual(readme.agents, ["d"]);
  assert.equal(readme.creep, false);
  const notes = checked.row("notes.txt::<file>");
  assert.equal(notes.type, "added");
  assert.equal(notes.creep, true);
  checked.exitIs(1);
});

test("member of a CREEP container: the container is reported once, the member is not", () => {
  const dir = repo({ f: "src/a.ts:\n  edit: [foo]\n" });
  edit(dir, { file: "src/a.ts", before: "this.size++", after: "this.size += 2" });
  const checked = check(dir);
  const box = checked.row("src/a.ts::Box");
  assert.equal(box.creep, true);
  assert.equal(box.why, "Box not in f's edit list");
  const grow = checked.row("src/a.ts::Box::grow");
  assert.equal(grow.creep, false);
  assert.equal(grow.why, "see container");
  let creeps = 0;
  for (const change of checked.report.changes) if (change.creep) creeps++;
  assert.equal(creeps, 1);
  checked.exitIs(1);
});

test("import change: the <top-level> entity is modified, in scope, not CREEP", () => {
  const dir = repo({ f: "src/a.ts:\n  edit: [foo]\n" });
  edit(dir, {
    file: "src/a.ts",
    before: 'import { x } from "./b.js";\n',
    after: 'import { x as other } from "./b.js";\nimport { x } from "./b.js";\n',
  });
  const checked = check(dir);
  assert.equal(checked.report.changes.length, 1);
  const top = checked.row("src/a.ts::<top-level>");
  assert.equal(top.type, "modified");
  assert.deepEqual(top.agents, ["f"]);
  assert.equal(top.creep, false);
  assert.equal(top.overlap, false);
  checked.exitIs(0);
});

test("npm test runs the acceptance script, then test:node, which (one CI shard at a time when TEST_SHARD is set), with config folders isolated and unit tests barred from writing files or spawning, the src, src/split, src/split/conflict, src/callers, src/lsp, src/nest, src/grant, src/implement, src/stack, src/report, src/hints, test, src/testing/config and scripts suites", () => {
  const pkg: { scripts: { test: string; "test:node": string } } = JSON.parse(readFileSync(fileURLToPath(new URL("../package.json", import.meta.url)), "utf8"));
  assert.equal(pkg.scripts.test, "test/acceptance.sh && npm run test:node");
  assert.equal(pkg.scripts["test:node"], "node --import ./src/testing/config/isolate.setup.ts --import ./src/testing/config/guard.setup.ts --test ${TEST_SHARD:+--test-shard=$TEST_SHARD} src/*.test.ts src/split/*.test.ts src/split/conflict/*.test.ts src/callers/*.test.ts src/lsp/*.test.ts src/nest/*.test.ts src/grant/*.test.ts src/implement/*.test.ts src/stack/*.test.ts src/report/*.test.ts src/hints/*.test.ts src/testing/config/*.test.ts test/*.test.ts scripts/*.test.ts");
});

test("check before start exits 2 and says to run start", () => {
  const result = cli(["check", init({}), "--json"]);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /no base/);
});

test("start run again over pending edits, with HEAD unmoved, exits 2 and the edit stays CREEP", () => {
  const dir = repo({ g: "src/a.ts: any\n" });
  edit(dir, { file: "src/b.ts", before: "= 1", after: "= 2" });
  write(dir, { ".scopes/g.yaml": "src/a.ts: any\nsrc/b.ts: any\n" });
  const restarted = cli(["start", dir]);
  assert.equal(restarted.status, 2);
  assert.match(restarted.stderr, /^sarhad: scopes differ from the plan recorded on base [0-9a-f]{12}: g \(changed since recorded\)/m);
  const checked = check(dir);
  assert.equal(checked.row("src/b.ts::x").creep, true);
  checked.exitIs(1);
});

test("start run again over pending edits, when the recorded base is itself a snapshot, exits 2", () => {
  const dir = init({ g: "src/a.ts: any\nsrc/b.ts: any\n" });
  edit(dir, { file: "src/b.ts", before: "= 1", after: "= 2" });
  assert.equal(cli(["start", dir]).status, 0);
  edit(dir, { file: "src/b.ts", before: "= 2", after: "= 3" });
  const restarted = cli(["start", dir]);
  assert.equal(restarted.status, 2);
  assert.match(restarted.stderr, /^working tree changed since base [0-9a-f]{12}/m);
});

test("start run again with the recorded base pruned exits 2 and keeps the base file", () => {
  const dir = init({ g: "src/a.ts: any\nsrc/b.ts: any\n" });
  edit(dir, { file: "src/b.ts", before: "= 1", after: "= 2" });
  assert.equal(cli(["start", dir]).status, 0);
  const gitDir = spawnSync("git", ["-C", dir, "rev-parse", "--absolute-git-dir"], { encoding: "utf8" }).stdout.trim();
  const baseFile = join(gitDir, "sarhad", "base");
  const before = readFileSync(baseFile, "utf8");
  assert.equal(spawnSync("git", ["-C", dir, "prune", "--expire=now"], { encoding: "utf8" }).status, 0);
  assert.equal(spawnSync("git", ["-C", dir, "cat-file", "-e", before.trim()], { encoding: "utf8" }).status !== 0, true);
  // Same tree would rebuild the same snapshot sha, so the tree must differ for the base to stay unreadable.
  edit(dir, { file: "src/b.ts", before: "= 2", after: "= 3" });
  const restarted = cli(["start", dir]);
  assert.equal(restarted.status, 2);
  assert.match(restarted.stderr, /cannot be read; commit or discard the changes, then delete .+ and run 'sarhad start/);
  assert.equal(readFileSync(baseFile, "utf8"), before);
});

test("start run again after the pending edits are discarded exits 0: the recorded base is a snapshot, not the tree", () => {
  const dir = init({ g: "src/a.ts: any\nsrc/b.ts: any\n" });
  edit(dir, { file: "src/b.ts", before: "= 1", after: "= 2" });
  assert.equal(cli(["start", dir]).status, 0);
  edit(dir, { file: "src/b.ts", before: "= 2", after: "= 1" });
  assert.equal(cli(["start", dir]).status, 0);
  check(dir).exitIs(0);
});

test("start run again on an unchanged tree exits 0 and keeps the base", () => {
  const dir = repo({ g: "src/a.ts: any\n" });
  assert.equal(cli(["start", dir]).status, 0);
  check(dir).exitIs(0);
});

interface GitCall { dir: string; args: string[] }

/** Runs git in dir and returns its trimmed stdout. */
function git(options: GitCall): string {
  const result = spawnSync("git", options.args, { cwd: options.dir, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

test("same dirty tree under another author: the second start records the same base", () => {
  const dir = init({ g: "src/a.ts: any\nsrc/b.ts: any\n" });
  edit(dir, { file: "src/b.ts", before: "= 1", after: "= 2" });
  assert.equal(cli(["start", dir]).status, 0);
  const gitDir = git({ dir, args: ["rev-parse", "--absolute-git-dir"] });
  const first = readFileSync(join(gitDir, "sarhad", "base"), "utf8").trim();
  rmSync(join(gitDir, "sarhad"), { recursive: true, force: true });
  git({ dir, args: ["config", "user.name", "someone else"] });
  git({ dir, args: ["config", "user.email", "else@x"] });
  assert.equal(cli(["start", dir]).status, 0);
  assert.equal(readFileSync(join(gitDir, "sarhad", "base"), "utf8").trim(), first);
});

test("base recorded before the pinned identity: start on the same dirty tree still works", () => {
  const dir = init({ g: "src/a.ts: any\nsrc/b.ts: any\n" });
  edit(dir, { file: "src/b.ts", before: "= 1", after: "= 2" });
  const gitDir = git({ dir, args: ["rev-parse", "--absolute-git-dir"] });
  // The snapshot an older sarhad wrote: same tree, author and committer from the git config.
  const head = git({ dir, args: ["rev-parse", "HEAD"] });
  const tree = spawnSync("sh", ["-c", "GIT_INDEX_FILE=\"$1/index\" git read-tree HEAD && GIT_INDEX_FILE=\"$1/index\" git add -A -- . ':!.scopes' && GIT_INDEX_FILE=\"$1/index\" git write-tree", "sh", gitDir], { cwd: dir, encoding: "utf8" });
  assert.equal(tree.status, 0, tree.stderr);
  const old = git({ dir, args: ["commit-tree", tree.stdout.trim(), "-p", head, "-m", "sarhad base snapshot"] });
  mkdirSync(join(gitDir, "sarhad"), { recursive: true });
  writeFileSync(join(gitDir, "sarhad", "base"), old + "\n");
  const started = cli(["start", dir]);
  assert.equal(started.status, 0, started.stderr);
  assert.match(started.stdout, /base [0-9a-f]{12} recorded/);
});

test("dirty tree with no user.name or user.email anywhere: start still succeeds", () => {
  const dir = init({ g: "src/a.ts: any\nsrc/b.ts: any\n" });
  git({ dir, args: ["config", "--unset", "user.name"] });
  git({ dir, args: ["config", "--unset", "user.email"] });
  const home = mkdtempSync(join(tmpdir(), "sarhad-home-"));
  dirs.push(home);
  edit(dir, { file: "src/b.ts", before: "= 1", after: "= 2" });
  const started = spawnSync(process.execPath, [CLI, "start", dir], { encoding: "utf8", timeout: 60_000, env: { ...process.env, HOME: home, XDG_CONFIG_HOME: home, GIT_CONFIG_NOSYSTEM: "1" } });
  assert.equal(started.status, 0, started.stderr);
  assert.match(started.stdout, /base [0-9a-f]{12} recorded/);
});

test("start run again after a commit re-baselines: the committed edit is no longer a change", () => {
  const dir = repo({ g: "src/a.ts: any\n" });
  edit(dir, { file: "src/b.ts", before: "= 1", after: "= 2" });
  for (const args of [["add", "-A"], ["commit", "-qm", "edit b"]]) assert.equal(spawnSync("git", args, { cwd: dir, encoding: "utf8" }).status, 0);
  assert.equal(cli(["start", dir]).status, 0);
  const checked = check(dir);
  assert.equal(checked.report.changes.length, 0);
  checked.exitIs(0);
});

test("start run again after a commit, with other edits still pending, re-baselines and exits 0", () => {
  const dir = repo({ g: "src/a.ts: any\nsrc/b.ts: any\n" });
  assert.equal(cli(["start", dir]).status, 0);
  edit(dir, { file: "src/b.ts", before: "= 1", after: "= 2" });
  write(dir, { "NOTES.md": "moved\n" });
  for (const args of [["add", "NOTES.md"], ["commit", "-qm", "notes"]]) assert.equal(spawnSync("git", args, { cwd: dir, encoding: "utf8" }).status, 0);
  assert.equal(cli(["start", dir]).status, 0);
  check(dir).exitIs(0);
});

test("start over an edit outside every scope, after an unrelated commit, exits 2 and the base file is unchanged; check still CREEP", () => {
  const dir = repo({ g: "src/a.ts: any\n" });
  const baseFile = join(git({ dir, args: ["rev-parse", "--absolute-git-dir"] }), "sarhad", "base");
  const before = readFileSync(baseFile, "utf8");
  edit(dir, { file: "src/b.ts", before: "= 1", after: "= 2" });
  write(dir, { "NOTES.md": "moved\n" });
  for (const args of [["add", "NOTES.md"], ["commit", "-qm", "notes"]]) assert.equal(spawnSync("git", args, { cwd: dir, encoding: "utf8" }).status, 0);
  const restarted = cli(["start", dir]);
  assert.equal(restarted.status, 2, restarted.stderr);
  assert.match(restarted.stderr, /^uncommitted edits outside every scope: src\/b\.ts; commit or discard them, or add them to a scope, then run 'sarhad start .+' again$/m);
  assert.equal(readFileSync(baseFile, "utf8"), before);
  const checked = check(dir);
  assert.equal(checked.row("src/b.ts::x").creep, true);
  checked.exitIs(1);
});

/** Started repo whose a.ts does not import b.ts, so renaming b.ts breaks no compile: a new compiler error would fail the check. */
function repoNotImporting(scopes: Record<string, string>): string {
  const dir = init(scopes);
  write(dir, { "src/a.ts": "export function foo(n: number): number {\n  return n + 1;\n}\n" });
  for (const args of [["add", "-A"], ["commit", "-qm", "a.ts no longer imports b.ts"]]) assert.equal(spawnSync("git", args, { cwd: dir, encoding: "utf8" }).status, 0);
  assert.equal(cli(["start", dir]).status, 0);
  return dir;
}

test("sarhad#110: rename inside an edit-list scope is clean", () => {
  const dir = repoNotImporting({ alpha: "src/**:\n  edit: [x]\n" });
  assert.equal(spawnSync("mv", [join(dir, "src/b.ts"), join(dir, "src/c.ts")]).status, 0);
  const checked = check(dir);
  const moved = checked.row("src/c.ts::x");
  assert.equal(moved.type, "moved");
  assert.deepEqual(moved.agents, ["alpha"]);
  assert.equal(moved.creep, false);
  checked.exitIs(0);
});

test("git mv inside an edit-list scope is clean; an unlisted entity is CREEP for its name", () => {
  const dir = repoNotImporting({ alpha: "src/**:\n  edit: [x]\n" });
  assert.equal(spawnSync("git", ["mv", "src/b.ts", "src/c.ts"], { cwd: dir, encoding: "utf8" }).status, 0);
  const clean = check(dir);
  assert.deepEqual(clean.row("src/c.ts::x").agents, ["alpha"]);
  assert.equal(clean.row("src/c.ts::x").creep, false);
  clean.exitIs(0);

  const other = repoNotImporting({ alpha: "src/**:\n  edit: [other]\n" });
  assert.equal(spawnSync("git", ["mv", "src/b.ts", "src/c.ts"], { cwd: other, encoding: "utf8" }).status, 0);
  const creep = check(other);
  assert.equal(creep.row("src/c.ts::x").why, "x not in alpha's edit list");
  creep.exitIs(1);
});

interface NewlineMoveOptions { scopes: string; target: string }

/** A committed, started repo whose src/a\nb.ts (newline in the name) defines x; `git mv` moves it to `target`. */
function newlineMoveRepo(options: NewlineMoveOptions): string {
  const dir = init({ alpha: options.scopes });
  assert.equal(spawnSync("git", ["rm", "-q", "src/b.ts"], { cwd: dir, encoding: "utf8" }).status, 0);
  write(dir, { "src/a.ts": "export function foo(n: number): number {\n  return n + 1;\n}\n", "src/a\nb.ts": "export const x = 1;\n" });
  for (const args of [["add", "-A"], ["commit", "-qm", "newline name"]]) assert.equal(spawnSync("git", args, { cwd: dir, encoding: "utf8" }).status, 0);
  assert.equal(cli(["start", dir]).status, 0);
  mkdirSync(dirname(join(dir, options.target)), { recursive: true });
  assert.equal(spawnSync("git", ["mv", "src/a\nb.ts", options.target], { cwd: dir, encoding: "utf8" }).status, 0);
  return dir;
}

test("git mv of a newline-named file inside an edit-list scope is clean (sarhad#106)", () => {
  const dir = newlineMoveRepo({ scopes: "src/**:\n  edit: [x]\n", target: "src/d.ts" });
  const checked = check(dir);
  assert.deepEqual(checked.row("src/d.ts::x").agents, ["alpha"]);
  assert.equal(checked.row("src/d.ts::x").creep, false);
  checked.exitIs(0);
});

test("git mv of a newline-named file out of its edit-list scope is CREEP", () => {
  const dir = newlineMoveRepo({ scopes: "src/**:\n  edit: [x]\n", target: "lib/d.ts" });
  const checked = check(dir);
  assert.equal(checked.row("lib/d.ts::x").creep, true);
  checked.exitIs(1);
});

test("sarhad#26 stays: move to an unscoped path is CREEP", () => {
  const dir = repoNotImporting({ g: "src/b.ts: any\n" });
  assert.equal(spawnSync("mv", [join(dir, "src/b.ts"), join(dir, "src/stray.ts")]).status, 0);
  const checked = check(dir);
  assert.equal(checked.row("src/stray.ts::x").creep, true);
  checked.exitIs(1);
});

test("sarhad#87: a comment-only file moved out of every scope is CREEP", () => {
  const dir = init({ g: "src/keep.ts: any\n" });
  write(dir, { "src/note.ts": "// a note\n" });
  for (const args of [["add", "-A"], ["commit", "-qm", "note"]]) assert.equal(spawnSync("git", args, { cwd: dir, encoding: "utf8" }).status, 0);
  assert.equal(cli(["start", dir]).status, 0);
  mkdirSync(join(dir, "lib"));
  assert.equal(spawnSync("mv", [join(dir, "src/note.ts"), join(dir, "lib/note.ts")]).status, 0);
  const checked = check(dir);
  assert.equal(checked.row("lib/note.ts::<file>").creep, true);
  checked.exitIs(1);
});

test("sarhad#87: a comment-only file moved inside one agent's any scopes is clean", () => {
  const dir = init({ g: "src/**: any\nlib/**: any\n" });
  write(dir, { "src/note.ts": "// a note\n" });
  for (const args of [["add", "-A"], ["commit", "-qm", "note"]]) assert.equal(spawnSync("git", args, { cwd: dir, encoding: "utf8" }).status, 0);
  assert.equal(cli(["start", dir]).status, 0);
  mkdirSync(join(dir, "lib"));
  assert.equal(spawnSync("mv", [join(dir, "src/note.ts"), join(dir, "lib/note.ts")]).status, 0);
  const checked = check(dir);
  assert.deepEqual(checked.row("lib/note.ts::<file>").agents, ["g"]);
  assert.equal(checked.row("lib/note.ts::<file>").creep, false);
  checked.exitIs(0);
});

test("sarhad#106: a newline in a file name is not matched by a scope glob's wildcards", () => {
  const dir = repo({ g: "src/**: any\n" });
  write(dir, { "src/new\nline.ts": "export const x = 1;\n" });
  const checked = check(dir);
  assert.deepEqual(checked.report.changes.filter((row) => row.creep), []);
  checked.exitIs(0);
});

test("sarhad#94: two scope files naming one agent are refused, exit 2", () => {
  const dir = init({ alpha: "src/a.ts:\n  edit: [foo]\n" });
  write(dir, { ".scopes/alpha.yml": "src/b.ts:\n  edit: [bar]\n" });
  const listed = cli(["scopes", dir]);
  assert.equal(listed.status, 2, listed.stdout);
  assert.equal(listed.stderr, "sarhad: .scopes/alpha.yaml and .scopes/alpha.yml both name agent alpha; keep one file per agent\n");
  const json = cli(["scopes", dir, "--json"]);
  assert.equal(json.status, 2, json.stdout);
});

test("sarhad#94: two different agents sharing an edit name stay an ERROR, exit 1", () => {
  const dir = init({ alpha: "src/a.ts:\n  edit: [foo]\n", beta: "src/a.ts:\n  edit: [foo]\n" });
  const listed = cli(["scopes", dir]);
  assert.equal(listed.status, 1, listed.stderr);
  assert.match(listed.stdout, /^ERROR src\/a\.ts: alpha and beta both edit foo$/m);
});

test("start over a file renamed outside every scope exits 2 and names both paths", () => {
  const dir = repo({ g: "src/a.ts: any\n" });
  assert.equal(spawnSync("mv", [join(dir, "src/b.ts"), join(dir, "src/stray.ts")]).status, 0);
  write(dir, { "NOTES.md": "moved\n" });
  for (const args of [["add", "NOTES.md"], ["commit", "-qm", "notes"]]) assert.equal(spawnSync("git", args, { cwd: dir, encoding: "utf8" }).status, 0);
  const restarted = cli(["start", dir]);
  assert.equal(restarted.status, 2, restarted.stderr);
  assert.match(restarted.stderr, /^uncommitted edits outside every scope: src\/b\.ts, src\/stray\.ts; /m);
});

test("start over an in-scope edit after an unrelated commit exits 0", () => {
  const dir = repo({ g: "src/a.ts: any\nsrc/b.ts: any\n" });
  edit(dir, { file: "src/b.ts", before: "= 1", after: "= 2" });
  write(dir, { "NOTES.md": "moved\n" });
  for (const args of [["add", "NOTES.md"], ["commit", "-qm", "notes"]]) assert.equal(spawnSync("git", args, { cwd: dir, encoding: "utf8" }).status, 0);
  assert.equal(cli(["start", dir]).status, 0);
  check(dir).exitIs(0);
});

test("start over an edit with no scopes written exits 0", () => {
  const dir = init({});
  edit(dir, { file: "src/b.ts", before: "= 1", after: "= 2" });
  assert.equal(cli(["start", dir]).status, 0);
});

test("start over an out-of-scope edit when a scope file does not parse exits 2 and the base file is unchanged", () => {
  const dir = repo({ g: "src/a.ts: any\n" });
  const baseFile = join(git({ dir, args: ["rev-parse", "--absolute-git-dir"] }), "sarhad", "base");
  const before = readFileSync(baseFile, "utf8");
  edit(dir, { file: "src/b.ts", before: "= 1", after: "= 2" });
  write(dir, { "NOTES.md": "moved\n", ".scopes/g.yaml": "'src/a**/util.ts': any\n" });
  for (const args of [["add", "NOTES.md", ".scopes"], ["commit", "-qm", "notes"]]) assert.equal(spawnSync("git", args, { cwd: dir, encoding: "utf8" }).status, 0);
  const restarted = cli(["start", dir]);
  assert.equal(restarted.status, 2, restarted.stderr);
  assert.match(restarted.stderr, /^sarhad: scopes do not read: scope glob "src\/a\*\*\/util\.ts" .*; fix \.scopes, then run 'sarhad start .+' again$/m);
  assert.equal(readFileSync(baseFile, "utf8"), before);
});

test("start over an out-of-scope edit when a scope file cannot be read exits 2", () => {
  const dir = repo({ g: "src/a.ts: any\n" });
  mkdirSync(join(dir, ".scopes", "unreadable.yaml"));
  edit(dir, { file: "src/b.ts", before: "= 1", after: "= 2" });
  write(dir, { "NOTES.md": "moved\n" });
  for (const args of [["add", "NOTES.md"], ["commit", "-qm", "notes"]]) assert.equal(spawnSync("git", args, { cwd: dir, encoding: "utf8" }).status, 0);
  const restarted = cli(["start", dir]);
  assert.equal(restarted.status, 2, restarted.stderr);
  assert.match(restarted.stderr, /^sarhad: scopes do not read: /m);
});

test("sarhad#188: start on a clean tree with a scope file that does not parse exits 2 and records no base", () => {
  const dir = init({ g: "'src/a**/util.ts': any\n" });
  assert.equal(cli(["start", dir]).status, 2);
  assert.ok(!existsSync(join(git({ dir, args: ["rev-parse", "--absolute-git-dir"] }), "sarhad", "base")));
});

test("repo given as a subdirectory: start and check read its files by repo-root path, not doubled", () => {
  const dir = init({});
  const sub = join(dir, "pkg", "app");
  mkdirSync(sub, { recursive: true });
  writeFileSync(join(sub, "a.ts"), "export function foo(n: number): number {\n  return n + 1;\n}\n");
  for (const args of [["add", "-A"], ["commit", "-qm", "sub"]]) assert.equal(spawnSync("git", args, { cwd: dir, encoding: "utf8" }).status, 0);
  assert.equal(cli(["start", sub]).status, 0);
  writeFileSync(join(sub, "a.ts"), "export function foo(n: number): number {\n  return n + 2;\n}\n");
  const result = cli(["check", sub, "--json"]);
  assert.doesNotMatch(result.stderr, /ENOENT/);
  assert.ok(result.status === 0 || result.status === 1, `check exited ${result.status}: ${result.stderr}`);
  const report: Report = JSON.parse(result.stdout);
  assert.ok(report.changes.some((c) => c.file === "pkg/app/a.ts"), `changes: ${JSON.stringify(report.changes.map((c) => c.file))}`);
});

test("repo given as a subdirectory with diff.relative=true: edited file is read without ENOENT", () => {
  const dir = init({});
  const sub = join(dir, "pkg", "app");
  mkdirSync(sub, { recursive: true });
  writeFileSync(join(sub, "a.ts"), "export function foo(n: number): number {\n  return n + 1;\n}\n");
  for (const args of [["add", "-A"], ["commit", "-qm", "sub"], ["config", "diff.relative", "true"]]) assert.equal(spawnSync("git", args, { cwd: dir, encoding: "utf8" }).status, 0);
  assert.equal(cli(["start", sub]).status, 0);
  writeFileSync(join(sub, "a.ts"), "export function foo(n: number): number {\n  return n + 2;\n}\n");
  const result = cli(["check", sub, "--json"]);
  assert.doesNotMatch(result.stderr, /ENOENT/);
  assert.ok(result.status === 0 || result.status === 1, `check exited ${result.status}: ${result.stderr}`);
  const report: Report = JSON.parse(result.stdout);
  assert.ok(report.changes.some((c) => c.file === "pkg/app/a.ts"), `changes: ${JSON.stringify(report.changes.map((c) => c.file))}`);
});

test("repo given as a subdirectory: an added and a renamed file are read without ENOENT", () => {
  const dir = init({});
  const sub = join(dir, "pkg", "app");
  mkdirSync(sub, { recursive: true });
  writeFileSync(join(sub, "a.ts"), "export function foo(n: number): number {\n  return n + 1;\n}\n");
  for (const args of [["add", "-A"], ["commit", "-qm", "sub"]]) assert.equal(spawnSync("git", args, { cwd: dir, encoding: "utf8" }).status, 0);
  assert.equal(cli(["start", sub]).status, 0);
  writeFileSync(join(sub, "new.ts"), "export const added = 1;\n");
  renameSync(join(sub, "a.ts"), join(sub, "renamed.ts"));
  writeFileSync(join(sub, "renamed.ts"), "export function foo(n: number): number {\n  return n + 3;\n}\n");
  const result = cli(["check", sub, "--json"]);
  assert.doesNotMatch(result.stderr, /ENOENT/);
  assert.ok(result.status === 0 || result.status === 1, `check exited ${result.status}: ${result.stderr}`);
  const report: Report = JSON.parse(result.stdout);
  const files = report.changes.map((c) => c.file);
  assert.ok(files.includes("pkg/app/new.ts"), `changes: ${JSON.stringify(files)}`);
  assert.ok(files.includes("pkg/app/renamed.ts"), `changes: ${JSON.stringify(files)}`);
  const renamed = report.changes.find((c) => c.file === "pkg/app/renamed.ts");
  assert.equal(renamed?.oldFile, "pkg/app/a.ts");
});

test("repo given as a subdirectory: a deleted file is read from its base without ENOENT, with and without diff.relative=true", () => {
  for (const config of [[], [["config", "diff.relative", "true"]]]) {
    const dir = init({});
    const sub = join(dir, "pkg", "app");
    mkdirSync(sub, { recursive: true });
    writeFileSync(join(sub, "a.ts"), "export function foo(n: number): number {\n  return n + 1;\n}\n");
    for (const args of [["add", "-A"], ["commit", "-qm", "sub"], ...config]) assert.equal(spawnSync("git", args, { cwd: dir, encoding: "utf8" }).status, 0);
    assert.equal(cli(["start", sub]).status, 0);
    rmSync(join(sub, "a.ts"));
    const result = cli(["check", sub, "--json"]);
    assert.doesNotMatch(result.stderr, /ENOENT/);
    assert.ok(result.status === 0 || result.status === 1, `check exited ${result.status}: ${result.stderr}`);
    const report: Report = JSON.parse(result.stdout);
    const deleted = report.changes.filter((c) => c.file === "pkg/app/a.ts" && c.type === "deleted");
    assert.ok(deleted.some((c) => c.path === "foo"), `changes: ${JSON.stringify(report.changes.map((c) => [c.file, c.path, c.type]))}`);
  }
});

test("repo given as a subdirectory with its own tsconfig: API changes match changes under repo-root paths", () => {
  const dir = init({});
  const sub = join(dir, "pkg", "app");
  write(sub, { "tsconfig.json": BASE["tsconfig.json"], "src/a.ts": "export function foo(n: number): number {\n  return n + 1;\n}\n" });
  for (const args of [["add", "-A"], ["commit", "-qm", "sub"]]) assert.equal(spawnSync("git", args, { cwd: dir, encoding: "utf8" }).status, 0);
  assert.equal(cli(["start", sub]).status, 0);
  writeFileSync(join(sub, "src", "a.ts"), "export function foo(n: number): string {\n  return \"x\";\n}\n");
  const result = cli(["check", sub, "--json"]);
  assert.doesNotMatch(result.stderr, /ENOENT/);
  assert.ok(result.status === 0 || result.status === 1, `check exited ${result.status}: ${result.stderr}`);
  const report: Report = JSON.parse(result.stdout);
  const foo = report.changes.find((c) => c.file === "pkg/app/src/a.ts" && c.path === "foo");
  assert.ok(foo, `changes: ${JSON.stringify(report.changes.map((c) => [c.file, c.path]))}`);
  assert.ok(foo.api, `no API change matched to ${foo.file}::${foo.path}`);
});

type Json = { apiChanges: { file: string; path: string; before?: string; after?: string }[]; newErrors: { file: string; code: string }[]; exit: number };
const SUB_A = "export function foo(n: number): number {\n  return n + 1;\n}\n";
const SUB_A_STRING = "export function foo(n: number): string {\n  return \"x\";\n}\n";

/** Repo root with a tsconfig of its own under pkg/app; `start` runs on the subdirectory. Returns [root, subdir]. */
function subRepo(tsconfig: string = BASE["tsconfig.json"]): [string, string] {
  const dir = init({});
  const sub = join(dir, "pkg", "app");
  write(sub, { "tsconfig.json": tsconfig, "src/a.ts": SUB_A });
  for (const args of [["add", "-A"], ["commit", "-qm", "sub"]]) assert.equal(spawnSync("git", args, { cwd: dir, encoding: "utf8" }).status, 0);
  assert.equal(cli(["start", sub]).status, 0);
  return [dir, sub];
}

interface DropOptions { dir: string; plugin: string }
/** Deletes the cached base snapshot of one plugin, so `check` must rebuild it in a worktree. */
function dropCache(options: DropOptions): void {
  const state = join(options.dir, ".git", "sarhad");
  const base = readFileSync(join(state, "base"), "utf8").trim();
  rmSync(join(state, "cache", `${base}-${QUERY_REVISION}`, `${options.plugin}.root-paths.json`));
}

function isJson(x: unknown): x is Json {
  return typeof x === "object" && x !== null && "apiChanges" in x && "newErrors" in x;
}
function parseReport(text: string): Json {
  const value: unknown = JSON.parse(text);
  assert.ok(isJson(value), text);
  return value;
}

test("repo given as a subdirectory with its base cache missing: the rebuilt base matches API changes under repo-root paths", () => {
  const [dir, sub] = subRepo();
  writeFileSync(join(sub, "src", "a.ts"), SUB_A_STRING);
  dropCache({ dir, plugin: "tsc" });
  const result = cli(["check", sub, "--json"]);
  assert.doesNotMatch(result.stderr, /ENOENT/);
  assert.ok(result.status === 0 || result.status === 1, `check exited ${result.status}: ${result.stderr}`);
  const report = parseReport(result.stdout);
  const api = report.apiChanges.find((a) => a.file === "pkg/app/src/a.ts" && a.path === "foo");
  assert.ok(api, `apiChanges: ${JSON.stringify(report.apiChanges)}`);
  assert.match(api.before ?? "", /number/);
  assert.match(api.after ?? "", /string/);
});

test("repo given as a subdirectory: new compiler errors are listed under repo-root paths in --json", () => {
  // rootDir keeps tsc from reporting a config error that hides the one in src/c.ts.
  const [, sub] = subRepo(`{ "compilerOptions": { "strict": true, "target": "es2022", "module": "nodenext", "rootDir": "src", "declaration": true, "skipLibCheck": true }, "include": ["src"] }\n`);
  writeFileSync(join(sub, "src", "c.ts"), "export const bad: number = \"x\";\n");
  const result = cli(["check", sub, "--json"]);
  assert.doesNotMatch(result.stderr, /ENOENT/);
  assert.equal(result.status, 1);
  const report = parseReport(result.stdout);
  assert.ok(report.newErrors.some((e) => e.file === "pkg/app/src/c.ts"), `newErrors: ${JSON.stringify(report.newErrors)}`);
});

test("sarhad#46: a compiler error in a file outside the subdirectory is listed under its repo-root path", () => {
  const dir = init({});
  write(dir, { "common/x.ts": "export function x(): number {\n  return 1;\n}\n" });
  const sub = join(dir, "pkg", "app");
  write(sub, { "tsconfig.json": `{ "compilerOptions": { "strict": true, "target": "es2022", "module": "nodenext", "rootDir": "../..", "declaration": true, "skipLibCheck": true }, "include": ["src", "../../common"] }\n`, "src/a.ts": SUB_A });
  for (const args of [["add", "-A"], ["commit", "-qm", "sub"]]) assert.equal(spawnSync("git", args, { cwd: dir, encoding: "utf8" }).status, 0);
  assert.equal(cli(["start", sub]).status, 0);
  writeFileSync(join(dir, "common", "x.ts"), "export function x(): number {\n  return \"x\";\n}\n");
  const result = cli(["check", sub, "--json"]);
  assert.doesNotMatch(result.stderr, /ENOENT/);
  assert.equal(result.status, 1, result.stderr);
  const report = parseReport(result.stdout);
  assert.ok(report.newErrors.some((e) => e.file === "common/x.ts" && e.code === "TS2322"), `newErrors: ${JSON.stringify(report.newErrors)}`);
  assert.ok(!report.newErrors.some((e) => e.file.includes("..")), `newErrors: ${JSON.stringify(report.newErrors)}`);
});

test("sarhad#66: start at the root, check from a package folder: apiChanges equal the root check's, one entry", () => {
  const dir = init({});
  write(dir, {
    "tsconfig.json": `{ "compilerOptions": { "strict": true, "target": "es2022", "module": "nodenext", "declaration": true, "skipLibCheck": true }, "include": ["pkg/app/src"] }\n`,
    "pkg/app/src/a.ts": "export function f(a: number): number {\n  return a;\n}\n",
  });
  for (const args of [["add", "-A"], ["commit", "-qm", "pkg"]]) assert.equal(spawnSync("git", args, { cwd: dir, encoding: "utf8" }).status, 0);
  assert.equal(cli(["start", dir]).status, 0);
  writeFileSync(join(dir, "pkg", "app", "src", "a.ts"), "export function f(a: number, b: string): number {\n  return a;\n}\n");
  const fromRoot = cli(["check", dir, "--json"]);
  const fromFolder = cli(["check", join(dir, "pkg", "app"), "--json"]);
  assert.equal(fromFolder.status, fromRoot.status, fromFolder.stderr);
  const rootReport = parseReport(fromRoot.stdout);
  const folderReport = parseReport(fromFolder.stdout);
  assert.equal(rootReport.apiChanges.length, 1, JSON.stringify(rootReport.apiChanges));
  assert.deepEqual(folderReport.apiChanges, rootReport.apiChanges);
});

test("sarhad#66: rebase over a base whose project.json names another version exits 2 and moves nothing", () => {
  const dir = repo({});
  const state = join(dir, ".git", "sarhad");
  const base = readFileSync(join(state, "base"), "utf8").trim();
  writeFileSync(join(state, "cache", `${base}-${QUERY_REVISION}`, "project.json"), JSON.stringify({ version: 2, prefix: "" }));
  const result = cli(["rebase", "HEAD", dir]);
  assert.equal(result.status, 2, result.stdout);
  assert.match(result.stderr, /was recorded by a newer sarhad/);
  assert.equal(readFileSync(join(state, "base"), "utf8").trim(), base);
});

test("sarhad#66: a base whose project.json names a version this sarhad does not know exits 2", () => {
  const dir = repo({});
  const state = join(dir, ".git", "sarhad");
  const base = readFileSync(join(state, "base"), "utf8").trim();
  writeFileSync(join(state, "cache", `${base}-${QUERY_REVISION}`, "project.json"), JSON.stringify({ version: 2, prefix: "" }));
  const result = cli(["check", dir]);
  assert.equal(result.status, 2, result.stdout);
  assert.match(result.stderr, /was recorded by a newer sarhad/);
});

function headOf(dir: string): string {
  return spawnSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).stdout.trim();
}

test("sarhad#66: rebase from a package folder over a base with no project.json records the folder it ran in", () => {
  const [dir, sub] = subRepo();
  const state = join(dir, ".git", "sarhad");
  const base = readFileSync(join(state, "base"), "utf8").trim();
  rmSync(join(state, "cache", `${base}-${QUERY_REVISION}`, "project.json"));
  // An empty commit: no scope is recorded, so one with a path would be refused.
  for (const args of [["commit", "--allow-empty", "-qm", "next"]]) assert.equal(spawnSync("git", args, { cwd: dir, encoding: "utf8" }).status, 0);
  const onto = headOf(dir);
  const result = cli(["rebase", onto, sub]);
  assert.equal(result.status, 0, result.stderr);
  const moved = JSON.parse(readFileSync(join(state, "cache", `${onto}-${QUERY_REVISION}`, "project.json"), "utf8"));
  assert.deepEqual(moved, { version: 1, prefix: "pkg/app/" });
});

test("sarhad#66: check from a package folder over a base with no project.json runs the plugin in that folder", () => {
  const [dir, sub] = subRepo();
  const state = join(dir, ".git", "sarhad");
  const base = readFileSync(join(state, "base"), "utf8").trim();
  rmSync(join(state, "cache", `${base}-${QUERY_REVISION}`, "project.json"));
  write(sub, { "src/a.ts": SUB_A_STRING });
  const report = parseReport(cli(["check", sub, "--json"]).stdout);
  assert.equal(report.apiChanges.length, 1, `apiChanges: ${JSON.stringify(report.apiChanges)}`);
  assert.match(report.apiChanges[0].after ?? "", /: string;$/, `apiChanges: ${JSON.stringify(report.apiChanges)}`);
});

test("sarhad#66: check from a package folder with the base's cache missing rebuilds it in that folder", () => {
  const [dir, sub] = subRepo();
  write(sub, { "src/a.ts": SUB_A_STRING });
  dropCache({ dir, plugin: "tsc" });
  const result = cli(["check", sub, "--json"]);
  assert.doesNotMatch(result.stderr, /ENOENT/);
  const report = parseReport(result.stdout);
  assert.equal(report.apiChanges.length, 1, `apiChanges: ${JSON.stringify(report.apiChanges)}`);
  assert.match(report.apiChanges[0].before ?? "", /: number;$/, `apiChanges: ${JSON.stringify(report.apiChanges)}`);
});

test("sarhad#66: a project.json that is not an object with a version exits 2 naming it, in check and rebase", () => {
  for (const text of ["null", "\"x\"", "{}", "{\"version\":1,\"prefix\":3}", "{\"version\":1,\"pre", ""]) {
    const dir = repo({});
    const state = join(dir, ".git", "sarhad");
    const base = readFileSync(join(state, "base"), "utf8").trim();
    writeFileSync(join(state, "cache", `${base}-${QUERY_REVISION}`, "project.json"), text);
    for (const args of [["check", dir], ["rebase", "HEAD", dir]]) {
      const result = cli(args);
      assert.equal(result.status, 2, `${text} ${args[0]}: ${result.stderr}`);
      assert.match(result.stderr, /has an unreadable project\.json/, `${text} ${args[0]}: ${result.stderr}`);
      assert.doesNotMatch(result.stderr, /TypeError/);
      assert.doesNotMatch(result.stderr, /SyntaxError|in JSON at position/);
    }
  }
});

test("repo given as a subdirectory absent at base, base cache missing: the base is empty, with no ENOENT", () => {
  const dir = init({});
  assert.equal(cli(["start", dir]).status, 0);
  const sub = join(dir, "pkg", "app");
  write(sub, { "tsconfig.json": BASE["tsconfig.json"], "src/a.ts": SUB_A });
  dropCache({ dir, plugin: "tsc" });
  const result = cli(["check", sub, "--json"]);
  assert.doesNotMatch(result.stderr, /ENOENT/);
  assert.ok(result.status === 0 || result.status === 1, `check exited ${result.status}: ${result.stderr}`);
  // start ran at the root, whose tsconfig does not include pkg/app: check runs the same folder, so pkg/app is not an API (sarhad#66).
  const report = parseReport(result.stdout);
  assert.deepEqual(report.apiChanges, []);
});

test("exported const whose inferred type changes through an edit elsewhere: listed in apiChanges", () => {
  const dir = init({});
  write(dir, { "src/d.ts": "export function dep(): number {\n  return 1;\n}\n", "src/v.ts": "import { dep } from \"./d.js\";\n\nexport const value = dep();\n" });
  for (const args of [["add", "-A"], ["commit", "-qm", "const"]]) assert.equal(spawnSync("git", args, { cwd: dir, encoding: "utf8" }).status, 0);
  assert.equal(cli(["start", dir]).status, 0);
  edit(dir, { file: "src/d.ts", before: "dep(): number {\n  return 1;", after: "dep(): string {\n  return \"1\";" });
  const result = cli(["check", dir, "--json"]);
  assert.ok(result.status === 0 || result.status === 1, `check exited ${result.status}: ${result.stderr}`);
  const report = parseReport(result.stdout);
  const api = report.apiChanges.find((a) => a.file === "src/v.ts" && a.path === "value");
  assert.ok(api, `apiChanges: ${JSON.stringify(report.apiChanges)}`);
  assert.match(api.before ?? "", /number/);
  assert.match(api.after ?? "", /string/);
});

test("exported const whose own literal changes: listed in apiChanges", () => {
  const dir = init({});
  write(dir, { "src/limits.ts": "export const limit = 1;\n" });
  for (const args of [["add", "-A"], ["commit", "-qm", "limit"]]) assert.equal(spawnSync("git", args, { cwd: dir, encoding: "utf8" }).status, 0);
  assert.equal(cli(["start", dir]).status, 0);
  edit(dir, { file: "src/limits.ts", before: "limit = 1;", after: "limit = \"many\";" });
  const result = cli(["check", dir, "--json"]);
  assert.ok(result.status === 0 || result.status === 1, `check exited ${result.status}: ${result.stderr}`);
  const report = parseReport(result.stdout);
  const api = report.apiChanges.find((a) => a.file === "src/limits.ts" && a.path === "limit");
  assert.ok(api, `apiChanges: ${JSON.stringify(report.apiChanges)}`);
  assert.match(api.after ?? "", /many/);
});

test("base cached under another query revision: not reused, check asks for start", () => {
  const dir = init({});
  write(dir, { "src/limits.ts": "export const limit = 1;\n" });
  for (const args of [["add", "-A"], ["commit", "-qm", "limit"]]) assert.equal(spawnSync("git", args, { cwd: dir, encoding: "utf8" }).status, 0);
  assert.equal(cli(["start", dir]).status, 0);
  const state = stateDir(dir);
  const base = readFileSync(join(state, "base"), "utf8").trim();
  const cacheRoot = join(state, "cache");
  assert.deepEqual(readdirSync(cacheRoot), [`${base}-${QUERY_REVISION}`]);
  renameSync(join(cacheRoot, `${base}-${QUERY_REVISION}`), join(cacheRoot, base));
  edit(dir, { file: "src/limits.ts", before: "limit = 1;", after: "limit = \"many\";" });
  const result = cli(["check", dir]);
  assert.equal(result.status, 2, result.stdout);
  assert.match(result.stderr, /no scopes recorded/);
});

test("@ts-ignore added in an out-of-scope file: modified, not cosmetic, CREEP", () => {
  const dir = repo({ f: "src/b.ts: any\n" });
  edit(dir, { file: "src/a.ts", before: "  return n + x;", after: "  // @ts-ignore\n  return n + x;" });
  const checked = check(dir);
  assert.deepEqual(checked.report.cosmetic, []);
  const foo = checked.row("src/a.ts::foo");
  assert.equal(foo.type, "modified");
  assert.equal(foo.creep, true);
  checked.exitIs(1);
});

test("@ts-ignore added in scope: modified, one WARN naming it, exit 0", () => {
  const dir = repo({ f: "src/a.ts:\n  edit: [foo]\n" });
  edit(dir, { file: "src/a.ts", before: "  return n + x;", after: "  // @ts-ignore\n  return n + x;" });
  const checked = check(dir);
  assert.equal(checked.row("src/a.ts::foo").type, "modified");
  assert.deepEqual(checked.report.warnings, ["new suppression in src/a.ts::foo: // @ts-ignore"]);
  checked.exitIs(0);
});

test("suppression added inside a member: one WARN, at the member, not also its container", () => {
  const dir = repo({ f: "src/a.ts:\n  edit: [Box]\n" });
  edit(dir, { file: "src/a.ts", before: "    this.size++;", after: "    // eslint-disable-next-line\n    this.size++;" });
  const checked = check(dir);
  assert.deepEqual(checked.report.warnings, ["new suppression in src/a.ts::Box::grow: // eslint-disable-next-line"]);
  checked.exitIs(0);
});

test("edit with no suppression: no suppression WARN", () => {
  const dir = repo({ f: "src/a.ts:\n  edit: [Box]\n" });
  edit(dir, { file: "src/a.ts", before: "    this.size++;", after: "    this.size += 2;" });
  const checked = check(dir);
  assert.equal(checked.row("src/a.ts::Box::grow").type, "modified");
  assert.deepEqual(checked.report.warnings, []);
  checked.exitIs(0);
});

test("ordinary comment added: still cosmetic, no WARN", () => {
  const dir = repo({});
  edit(dir, { file: "src/a.ts", before: "  return n + x;", after: "  // adds the offset\n  return n + x;" });
  const checked = check(dir);
  assert.deepEqual(checked.report.cosmetic, ["src/a.ts::foo"]);
  assert.deepEqual(checked.report.changes, []);
  assert.deepEqual(checked.report.warnings, []);
  checked.exitIs(0);
});

test("Python `# type: ignore` added: modified, not cosmetic", () => {
  const dir = init({ f: "py/m.py: any\n" });
  write(dir, { "py/m.py": "def f(n):\n    return n + 1\n" });
  for (const args of [["add", "-A"], ["commit", "-qm", "py"]]) assert.equal(spawnSync("git", args, { cwd: dir }).status, 0);
  assert.equal(cli(["start", dir]).status, 0);
  edit(dir, { file: "py/m.py", before: "n + 1\n", after: "n + 1  # type: ignore\n" });
  const checked = check(dir);
  assert.deepEqual(checked.report.cosmetic, []);
  assert.equal(checked.row("py/m.py::f").type, "modified");
  assert.deepEqual(checked.report.warnings, ["new suppression in py/m.py::f: # type: ignore"]);
  checked.exitIs(0);
});

for (const comment of ["# NOQA: E501", "# pylint: disable=no-member"]) {
  test(`Python \`${comment}\` added: modified, with a WARN`, () => {
    const dir = init({ f: "py/m.py: any\n" });
    write(dir, { "py/m.py": "def f(n):\n    return n + 1\n" });
    for (const args of [["add", "-A"], ["commit", "-qm", "py"]]) assert.equal(spawnSync("git", args, { cwd: dir }).status, 0);
    assert.equal(cli(["start", dir]).status, 0);
    edit(dir, { file: "py/m.py", before: "n + 1\n", after: `n + 1  ${comment}\n` });
    const checked = check(dir);
    assert.equal(checked.row("py/m.py::f").type, "modified");
    assert.deepEqual(checked.report.warnings, [`new suppression in py/m.py::f: ${comment}`]);
  });
}

test("@ts-nocheck added at the top of an out-of-scope file: <top-level> modified, CREEP", () => {
  const dir = repo({ f: "src/b.ts: any\n" });
  edit(dir, { file: "src/a.ts", before: 'import { x }', after: '// @ts-nocheck\nimport { x }' });
  const checked = check(dir);
  assert.deepEqual(checked.report.cosmetic, []);
  const top = checked.row("src/a.ts::<top-level>");
  assert.equal(top.type, "modified");
  assert.equal(top.creep, true);
  assert.deepEqual(checked.report.warnings, ["new suppression in src/a.ts::<top-level>: // @ts-nocheck"]);
  checked.exitIs(1);
});

type ScopesReport = { findings: { level: string; file?: string; glob?: string; agents: string[]; message: string }[]; exit: number };
function scopesOf(dir: string): { code: number; report: ScopesReport } {
  const result = cli(["scopes", dir, "--json"]);
  return { code: result.status ?? -1, report: JSON.parse(result.stdout) };
}

test("scopes: two agents' edit lists share a name: ERROR on that file, exit 1", () => {
  const dir = init({ p: "src/a.ts:\n  edit: [foo, Box]\n", q: "src/*.ts:\n  edit: [foo]\n" });
  const { code, report } = scopesOf(dir);
  assert.deepEqual(report.findings, [{ level: "ERROR", file: "src/a.ts", agents: ["p", "q"], message: "p and q both edit foo" }]);
  assert.equal(code, 1);
  assert.equal(report.exit, 1);
});

test("scopes: an any scope overlapping another agent's scope is an ERROR", () => {
  const dir = init({ p: "src/**: any\n", q: "src/b.ts:\n  edit: [x]\n" });
  const { code, report } = scopesOf(dir);
  assert.deepEqual(report.findings, [{ level: "ERROR", file: "src/b.ts", agents: ["p", "q"], message: "p's any scope overlaps q's" }]);
  assert.equal(code, 1);
});

test("scopes: two agents who may add or append to one file: WARN, exit 0", () => {
  const dir = init({ p: "src/a.ts:\n  edit: [foo]\n  add: true\n", q: "src/a.ts: append\n" });
  const { code, report } = scopesOf(dir);
  assert.deepEqual(report.findings, [{ level: "WARN", file: "src/a.ts", agents: ["p", "q"], message: "p and q may both add here; new names may collide" }]);
  assert.equal(code, 0);
});

test("scopes: a glob matching no tracked file is a WARN; disjoint edit lists are clean", () => {
  const dir = init({ p: "src/a.ts:\n  edit: [foo]\nscr/**: any\n", q: "src/a.ts:\n  edit: [Box]\n" });
  const { code, report } = scopesOf(dir);
  assert.deepEqual(report.findings, [{ level: "WARN", glob: "scr/**", agents: ["p"], message: "p's glob scr/** matches no tracked file" }]);
  assert.equal(code, 0);
});

test("scopes: an exact path to a file not yet created, in an existing folder, is not a WARN", () => {
  const dir = init({ p: "src/new.test.ts:\n  edit: [foo]\n", q: "src/a.ts:\n  edit: [Box]\n" });
  const { code, report } = scopesOf(dir);
  assert.deepEqual(report.findings, []);
  assert.equal(code, 0);
});

test("scopes: an exact path whose folder does not exist is a WARN, as a likely typo", () => {
  const dir = init({ p: "src/nwe/new.ts:\n  edit: [foo]\n", q: "src/a.ts:\n  edit: [Box]\n" });
  const { code, report } = scopesOf(dir);
  assert.deepEqual(report.findings, [{ level: "WARN", glob: "src/nwe/new.ts", agents: ["p"], message: "p's glob src/nwe/new.ts matches no tracked file" }]);
  assert.equal(code, 0);
});

test("scopes: a glob in an existing folder that matches nothing is still a WARN", () => {
  const dir = init({ p: "src/*.tsx:\n  edit: [foo]\n", q: "src/a.ts:\n  edit: [Box]\n" });
  const { report } = scopesOf(dir);
  assert.deepEqual(report.findings, [{ level: "WARN", glob: "src/*.tsx", agents: ["p"], message: "p's glob src/*.tsx matches no tracked file" }]);
});

test("scopes in text, and start prints the same findings without failing", () => {
  const dir = init({ p: "src/a.ts:\n  edit: [foo]\n", q: "src/a.ts:\n  edit: [foo]\n" });
  const text = cli(["scopes", dir]);
  assert.equal(text.status, 1);
  assert.equal(text.stdout, "ERROR src/a.ts: p and q both edit foo\nresult: 1 ERROR, 0 WARN\n");
  const started = cli(["start", dir]);
  assert.equal(started.status, 0);
  assert.match(started.stdout, /^ERROR src\/a\.ts: p and q both edit foo\n/);
});

test("scopes in a repo given as a subdirectory: the root .scopes is read, and its globs match repo-root paths (sarhad#61)", () => {
  const dir = init({ p: "src/a.ts:\n  edit: [foo]\n", q: "src/a.ts:\n  edit: [foo]\n" });
  write(dir, { "pkg/app/.scopes/r.yaml": "src/a.ts: any\n" });
  const { report } = scopesOf(join(dir, "pkg", "app"));
  assert.deepEqual(report.findings, [{ level: "ERROR", file: "src/a.ts", agents: ["p", "q"], message: "p and q both edit foo" }]);
});

test("start and check given a subdirectory read the root .scopes (sarhad#61)", () => {
  const dir = init({ f: "src/**: any\n" });
  const src = join(dir, "src");
  assert.equal(cli(["start", src]).status, 0);
  write(dir, { "src/b.ts": "export const x = 2;\n" });
  const checked = cli(["check", src]);
  assert.equal(checked.status, 0, checked.stdout + checked.stderr);
});

test("start refuses a scope file that does not parse, naming the reason, and records no base", () => {
  const dir = init({ p: "src/a.ts:\n  edit: [foo\n" });
  const started = cli(["start", dir]);
  assert.equal(started.status, 2);
  assert.match(started.stderr, /^sarhad: scopes do not read: /);
  assert.doesNotMatch(started.stderr, /do not read: \w*Error:/); // the reason, not the error's class name
  assert.doesNotMatch(started.stdout, /recorded/);
});

test("CREEP in a file exactly one agent is scoped to names that agent as suspect, in JSON and text", () => {
  const dir = repo({ f: "src/a.ts:\n  edit: [foo]\n" });
  edit(dir, { file: "src/a.ts", before: "this.size++", after: "this.size += 2" });
  const checked = check(dir);
  assert.equal(checked.row("src/a.ts::Box").suspect, "f");
  assert.equal(checked.row("src/a.ts::Box::grow").suspect, undefined);
  const text = cli(["check", dir]).stdout;
  assert.match(text, /CREEP \(Box not in f's edit list\) suspect: f\n/);
  assert.match(text, /Box::grow .* \(container CREEP\)\n/);
});

test("CREEP with no suspect when no agent, or two agents, are scoped to the file", () => {
  const dir = repo({ p: "src/a.ts:\n  edit: [foo]\n", q: "src/a.ts:\n  edit: [foo]\n" });
  edit(dir, { file: "src/a.ts", before: "this.size++", after: "this.size += 2" });
  edit(dir, { file: "src/b.ts", before: "x = 1", after: "x = 2" });
  const checked = check(dir);
  assert.equal(checked.row("src/a.ts::Box").creep, true);
  assert.equal("suspect" in checked.row("src/a.ts::Box"), false);
  assert.equal(checked.row("src/b.ts::x").creep, true);
  assert.equal("suspect" in checked.row("src/b.ts::x"), false);
});

test("CREEP move: the one agent scoped to the source file is the suspect", () => {
  const dir = repo({ m: "src/a.ts:\n  edit: [Box]\n" });
  edit(dir, { file: "src/a.ts", before: FOO + "\n", after: "" });
  edit(dir, { file: "src/b.ts", before: "export const x = 1;\n", after: "export const x = 1;\n\n" + FOO });
  const moved = check(dir).row("src/b.ts::foo");
  assert.equal(moved.type, "moved");
  assert.equal(moved.creep, true);
  assert.equal(moved.suspect, "m");
});

test("each change row carries its line delta; a ~ row shows it as +N/-M", () => {
  const dir = repo({ f: "src/a.ts:\n  edit: [foo]\n" });
  edit(dir, { file: "src/a.ts", before: "  return n + x;\n", after: "  const m = n * 2;\n  const k = m + 1;\n  return k + x;\n" });
  const foo = check(dir).row("src/a.ts::foo");
  assert.deepEqual([foo.linesAdded, foo.linesRemoved], [3, 1]);
  assert.match(cli(["check", dir]).stdout, /~ foo +body \+3\/-1/);
});

test("an added entity counts all its lines as added", () => {
  const dir = repo({ f: "src/b.ts:\n  add: true\n" });
  edit(dir, { file: "src/b.ts", before: "export const x = 1;\n", after: "export const x = 1;\nfunction two() {\n  return 2;\n}\n" });
  const two = check(dir).row("src/b.ts::two");
  assert.deepEqual([two.linesAdded, two.linesRemoved], [3, 0]);
});

/** The recorded scopes file for the current base: <git dir>/sarhad/cache/<base>/scopes.json. */
function recordedScopes(dir: string): string {
  const gitDir = spawnSync("git", ["rev-parse", "--absolute-git-dir"], { cwd: dir, encoding: "utf8" }).stdout.trim();
  const base = readFileSync(join(gitDir, "sarhad", "base"), "utf8").trim();
  return join(gitDir, "sarhad", "cache", `${base}-${QUERY_REVISION}`, "scopes.json");
}

test("an agent that adds itself a file under .scopes after start is still CREEP", () => {
  const dir = repo({ g: "src/a.ts: any\n" });
  write(dir, { ".scopes/g.yaml": "src/a.ts: any\nsrc/b.ts: any\n" });
  edit(dir, { file: "src/b.ts", before: "= 1", after: "= 2" });
  const checked = check(dir);
  assert.equal(checked.row("src/b.ts::x").creep, true);
  assert.deepEqual(checked.row("src/b.ts::x").agents, []);
  checked.exitIs(1);
});

test("a new .scopes file granting src/b.ts after start is still CREEP", () => {
  const dir = repo({ g: "src/a.ts: any\n" });
  write(dir, { ".scopes/h.yaml": "src/b.ts: any\n" });
  edit(dir, { file: "src/b.ts", before: "= 1", after: "= 2" });
  const checked = check(dir);
  assert.equal(checked.row("src/b.ts::x").creep, true);
  checked.exitIs(1);
});

test("a deleted scopes record exits 2 and says to run start again", () => {
  const dir = repo({ g: "src/a.ts: any\n" });
  rmSync(recordedScopes(dir));
  const result = cli(["check", dir, "--json"]);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /no scopes recorded for base [0-9a-f]{12}; run 'sarhad start .* again/);
});

test("add: true lets the agent create a new file in its glob, not a file outside it", () => {
  const dir = repo({ g: "src/new.ts:\n  add: true\n" });
  write(dir, { "src/new.ts": "export const x = 1\n", "src/other.ts": "export const y = 1\n" });
  const checked = check(dir);
  assert.equal(checked.row("src/new.ts::x").creep, false);
  assert.equal(checked.row("src/other.ts::y").creep, true);
  checked.exitIs(1);
});

test("a failed start keeps the scopes recorded before it", () => {
  const dir = repo({ g: "src/a.ts: any\n" });
  write(dir, { ".scopes/h.yaml": "src/b.ts: any\n" });
  const broken = spawnSync(process.execPath, [CLI, "start", dir], { encoding: "utf8", timeout: 60_000, env: { ...process.env, SWARM_TSC: "/nonexistent/tsc" } });
  assert.notEqual(broken.status, 0);
  assert.equal(broken.stderr, "sarhad: spawnSync /nonexistent/tsc ENOENT\n");
  edit(dir, { file: "src/b.ts", before: "= 1", after: "= 2" });
  const checked = check(dir);
  assert.equal(checked.row("src/b.ts::x").creep, true);
  checked.exitIs(1);
});

test("re-running start on the same base keeps the scopes recorded first", () => {
  const dir = repo({ g: "src/a.ts: any\n" });
  write(dir, { ".scopes/g.yaml": "src/a.ts: any\nsrc/b.ts: any\n" });
  const restarted = cli(["start", dir]);
  assert.equal(restarted.status, 2);
  assert.match(restarted.stderr, /sarhad: scopes differ from the plan recorded on base [0-9a-f]{12}: g \(changed since recorded\)/);
  edit(dir, { file: "src/b.ts", before: "= 1", after: "= 2" });
  const checked = check(dir);
  assert.equal(checked.row("src/b.ts::x").creep, true);
  checked.exitIs(1);
});

test("scopes written after a start with none are recorded by the next start", () => {
  const dir = init({});
  assert.equal(cli(["start", dir]).status, 0);
  write(dir, { ".scopes/g.yaml": "src/b.ts: any\n" });
  const started = cli(["start", dir]);
  assert.equal(started.status, 0);
  assert.equal(started.stderr, "");
  edit(dir, { file: "src/b.ts", before: "= 1", after: "= 2" });
  const checked = check(dir);
  assert.equal(checked.row("src/b.ts::x").creep, false);
  checked.exitIs(0);
});

test("start and check run when .scopes/ is git-ignored and untracked, as a swarm sets it up", () => {
  const dir = init({});
  write(dir, { ".scopes/g.yaml": "src/a.ts: any\n" });
  appendFileSync(join(dir, ".git", "info", "exclude"), ".scopes/\n");
  const started = cli(["start", dir]);
  assert.equal(started.status, 0, started.stderr);
  edit(dir, { file: "src/b.ts", before: "= 1", after: "= 2" });
  edit(dir, { file: "src/a.ts", before: "n + x;", after: "n + x + 1;" });
  const checked = check(dir);
  assert.deepEqual(checked.row("src/a.ts::foo").agents, ["g"]);
  assert.equal(checked.row("src/a.ts::foo").creep, false);
  assert.equal(checked.row("src/b.ts::x").creep, true);
  checked.exitIs(1);
});

test("a snapshot keeps the base's .scopes entries when .scopes files change or move into src/", () => {
  const dir = init({ g: "src/a.ts: any\n", h: "src/b.ts: any\n" });
  write(dir, { ".scopes/g.yaml": "src/b.ts: any\nsrc/a.ts: any\n" });
  renameSync(join(dir, ".scopes", "h.yaml"), join(dir, "src", "h.yaml"));
  const snapshot = snapshotCommit(dir);
  assert.notEqual(snapshot, gitIn(dir, ["rev-parse", "HEAD"]));
  assert.equal(gitIn(dir, ["ls-tree", "-r", snapshot, "--", ".scopes"]), gitIn(dir, ["ls-tree", "-r", "HEAD", "--", ".scopes"]));
  assert.equal(gitIn(dir, ["show", `${snapshot}:.scopes/g.yaml`]), "src/a.ts: any");
  assert.equal(gitIn(dir, ["show", `${snapshot}:src/h.yaml`]), "src/b.ts: any");
});

test("a tracked src/ file moved into .scopes/ still reports its deletion", () => {
  const dir = repo({ g: "src/a.ts: any\nsrc/b.ts: any\n" });
  renameSync(join(dir, "src", "b.ts"), join(dir, ".scopes", "b.ts"));
  const report: Report = JSON.parse(cli(["check", dir, "--json"]).stdout);
  const deleted = report.changes.filter((c) => c.file === "src/b.ts" && c.type === "deleted");
  assert.ok(deleted.length > 0, `changes: ${JSON.stringify(report.changes.map((c) => [c.file, c.path, c.type]))}`);
});

/** Writes files and commits them, then `sarhad start` on `start` (the repo root unless given). */
interface CommitOptions { dir: string; files: Record<string, string>; start?: string }
function commitAndStart(options: CommitOptions): void {
  write(options.dir, options.files);
  for (const args of [["add", "-A"], ["commit", "-qm", "more"]]) assert.equal(spawnSync("git", args, { cwd: options.dir, encoding: "utf8" }).status, 0);
  assert.equal(cli(["start", options.start ?? options.dir]).status, 0);
}

const CART = `declare function describe(title: string, body: () => void): void;
declare function it(title: string, body: () => void): void;

describe("Cart", () => {
  it("rejects empty checkout", () => {
    if (1 > 2) throw new Error("empty");
  });
});
`;

test("append-only test file: editing an existing it case is CREEP", () => {
  const dir = init({ t: "src/cart.test.ts: append\n" });
  commitAndStart({ dir, files: { "src/cart.test.ts": CART } });
  edit(dir, { file: "src/cart.test.ts", before: "1 > 2", after: "1 > 3" });
  const checked = check(dir);
  assert.equal(checked.row("src/cart.test.ts::describe Cart > test rejects empty checkout").creep, true);
  checked.exitIs(1);
});

test("append-only test file: a new it case inside an existing describe passes", () => {
  const dir = init({ t: "src/cart.test.ts: append\n" });
  commitAndStart({ dir, files: { "src/cart.test.ts": CART } });
  edit(dir, { file: "src/cart.test.ts", before: "  });\n});", after: "  });\n  it(\"adds an item\", () => {});\n});" });
  const checked = check(dir);
  assert.equal(checked.row("src/cart.test.ts::describe Cart > test adds an item").type, "added");
  checked.exitIs(0);
});

test("inline import types and intersections: check right after start is clean, and a change inside the import type is seen", () => {
  const dir = init({ g: "src/**: any\n" });
  commitAndStart({ dir, files: {
    "src/box.ts": "export interface Box<T> { value: T }\nexport function box<T>(value: T): Box<T> {\n  return { value };\n}\n",
    "src/wrap.ts": `import { box } from "./box.js";
export function wrap() {
  return box({ n: 1 });
}
export type Both = { a: 1 } & { b: 2 } & { c: 3 };
export function ready(): boolean {
  return true;
}
`,
  } });
  const clean = cli(["check", dir, "--json"]);
  assert.equal(clean.status, 0, clean.stderr);
  assert.deepEqual(parseReport(clean.stdout).apiChanges, []);
  edit(dir, { file: "src/wrap.ts", before: "n: 1", after: "n: \"1\"" });
  const report = parseReport(cli(["check", dir, "--json"]).stdout);
  assert.deepEqual(report.apiChanges.map((api) => api.path), ["wrap"]);
  assert.match(report.apiChanges[0].after ?? "", /import\("\.\/box\.js"\)\.Box<\{ n: string; \}>/);
});

test("workspace package with its base cache missing: its own node_modules resolves in the rebuilt base", () => {
  const dir = init({});
  const web = join(dir, "packages", "web");
  write(dir, {
    ".gitignore": "node_modules\n",
    "package.json": "{ \"private\": true }\n",
    "packages/web/package.json": "{ \"name\": \"web\", \"type\": \"module\" }\n",
    "packages/web/node_modules/dep/package.json": "{ \"name\": \"dep\", \"types\": \"index.d.ts\" }\n",
    "packages/web/node_modules/dep/index.d.ts": "export declare function dep(): number;\n",
  });
  commitAndStart({ dir, start: web, files: {
    "packages/web/tsconfig.json": BASE["tsconfig.json"].replace('"strict": true', '"strict": true, "rootDir": "src"'),
    "packages/web/src/a.ts": "import { dep } from \"dep\";\nexport function value() {\n  return dep();\n}\n",
  } });
  // A package added since the base has no directory to link into there.
  write(dir, { "packages/later/package.json": "{ \"name\": \"later\" }\n", "packages/later/node_modules/x/index.d.ts": "" });
  assert.equal(spawnSync("git", ["add", "-A"], { cwd: dir, encoding: "utf8" }).status, 0);
  dropCache({ dir, plugin: "tsc" });
  const result = cli(["check", web, "--json"]);
  // The new package outside packages/web is reported too (sarhad#20), and no scope claims it.
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /WARN no cached base/);
  const report = parseReport(result.stdout);
  assert.deepEqual([report.apiChanges, report.newErrors], [[], []]);
});

test("file names git quotes (non-ASCII, a quote, a tab, a trailing space) are read and reported as stored", () => {
  const dir = repo({ g: "src/**: any\n" });
  const names = ["src/é.ts", "src/日本.ts", "src/q\"uote.ts", "src/tab\there.ts", "src/zz.ts "];
  write(dir, Object.fromEntries(names.map((name, index) => [name, `export const v${index} = ${index};\n`])));
  const checked = check(dir);
  const plain = names.slice(0, -1);
  for (const [index, name] of plain.entries()) assert.equal(checked.row(`${name}::v${index}`).creep, false);
  // Not a .ts name once the space is kept, so it is one <file> row.
  assert.equal(checked.row("src/zz.ts ::<file>").creep, false);
  checked.exitIs(0);
});

test("symlinks are read as their target path: a dangling link, a link to a folder and a retargeted link", () => {
  const dir = init({ g: "src/**: any\n" });
  symlinkSync("b.ts", join(dir, "src/link.ts"));
  for (const args of [["add", "-A"], ["commit", "-qm", "link"]]) assert.equal(spawnSync("git", args, { cwd: dir }).status, 0);
  assert.equal(cli(["start", dir]).status, 0);
  rmSync(join(dir, "src/link.ts"));
  symlinkSync("a.ts", join(dir, "src/link.ts"));
  symlinkSync("missing.ts", join(dir, "src/dangling.ts"));
  mkdirSync(join(dir, "src/folder"));
  symlinkSync("folder", join(dir, "src/folder-link"));
  const checked = check(dir);
  const files = new Set<string>();
  for (const change of checked.report.changes) files.add(change.file);
  for (const file of ["src/link.ts", "src/dangling.ts", "src/folder-link"]) assert.ok(files.has(file), `${file} not reported`);
  checked.exitIs(0);
});

test("a submodule that moved to another commit is read as that commit, not as a file", () => {
  const inner = mkdtempSync(join(tmpdir(), "sarhad-inner-"));
  dirs.push(inner);
  interface RunOptions { args: string[] }
  function run(cwd: string, options: RunOptions) {
    assert.equal(spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@x", "-c", "protocol.file.allow=always", ...options.args], { cwd }).status, 0);
  }
  run(inner, { args: ["init", "-q"] });
  run(inner, { args: ["commit", "-q", "--allow-empty", "-m", "one"] });
  const dir = init({ g: "vendor/**: any\n" });
  run(dir, { args: ["submodule", "add", "-q", inner, "vendor/inner"] });
  run(dir, { args: ["commit", "-qm", "submodule"] });
  assert.equal(cli(["start", dir]).status, 0);
  run(join(dir, "vendor/inner"), { args: ["commit", "-q", "--allow-empty", "-m", "two"] });
  const checked = check(dir);
  assert.equal(checked.row("vendor/inner::<file>").creep, false);
  checked.exitIs(0);
});

test("sarhad#59: a tsconfig with no rootDir still reports a new compiler error", () => {
  const dir = init({ g: "src/**: any\n" });
  assert.equal(cli(["start", dir]).status, 0);
  edit(dir, { file: "src/a.ts", before: "return n + x;", after: "return \"s\";" });
  const checked = cli(["check", dir]);
  assert.equal(checked.status, 1, checked.stdout);
  assert.match(checked.stdout, /^tsc: \+1 error\b/m);
});

test("sarhad#59: a tsc error with no file, such as a missing files entry, is counted by start", () => {
  const dir = init({ g: "src/**: any\n" });
  write(dir, { "tsconfig.json": `{ "compilerOptions": { "strict": true, "rootDir": "src", "declaration": true }, "files": ["src/a.ts", "src/missing.ts"] }\n` });
  for (const args of [["add", "-A"], ["commit", "-qm", "missing files entry"]]) assert.equal(spawnSync("git", args, { cwd: dir, encoding: "utf8" }).status, 0);
  const started = cli(["start", dir]);
  assert.equal(started.status, 0, started.stderr);
  assert.match(started.stdout, /^tsc: base has 1 error\b/m);
});

test("a changed signature names the same files outside every scope from a subfolder as from the root", () => {
  const [dir, sub] = subRepo();
  write(dir, { "README.md": "call foo here\n" });
  write(sub, { "src/a.ts": SUB_A_STRING });
  const fromRoot = check(dir).report.warnings;
  const fromSub = check(sub).report.warnings;
  assert.ok(fromRoot.includes("foo sig changed; mentioned outside every scope in README.md:1"), fromRoot.join("\n"));
  assert.deepEqual(fromSub, fromRoot);
});
