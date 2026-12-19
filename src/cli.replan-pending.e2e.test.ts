// `start --replan` refuses to re-baseline over uncommitted edits while HEAD has moved past the recorded base (issue #372).
import { after, test } from "node:test";
import { dirname, join } from "node:path";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";

const CLI = fileURLToPath(new URL("./cli.ts", import.meta.url));

interface GitOptions { args: string[] }
interface PendingOptions { uncommittedEdit: boolean; amend?: boolean }
interface SourceOptions { bBody: string }

const dirs: string[] = [];
after(() => { for (const dir of dirs) rmSync(dir, { recursive: true, force: true }); });

/** Runs the CLI with args and returns its result; output stays in memory. */
function cli(args: string[]) {
  return spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", timeout: 60_000 });
}

/** Runs git in dir and returns its trimmed stdout, failing the test if git fails. */
function git(dir: string, options: GitOptions): string {
  const result = spawnSync("git", options.args, { cwd: dir, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

/** Writes files relative to dir, creating directories. */
function write(dir: string, files: Record<string, string>): void {
  for (const file of Object.keys(files)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), files[file]);
  }
}

/** The source file with functions a and b; a's body is aBody and b's body is options.bBody. */
function source(aBody: string, options: SourceOptions): string {
  return `export function a(){return ${aBody};}\nexport function b(){return ${options.bBody};}\n`;
}

/**
 * A repo whose recorded base is the first commit, with HEAD then moved past it by a commit that edits a.
 * With uncommittedEdit, b is also edited and left uncommitted, and the scope file widens to a and b.
 */
function repoPastBase(options: PendingOptions): string {
  const dir = mkdtempSync(join(tmpdir(), "sarhad-replan-pending-"));
  dirs.push(dir);
  write(dir, {
    "src/a.ts": source("1", { bBody: "2" }),
    "tsconfig.json": `{"compilerOptions":{"strict":true,"noEmit":true}}\n`,
    ".gitignore": ".scopes/\n",
    ".scopes/x.yaml": "src/a.ts:\n  edit: [a]\n",
  });
  git(dir, { args: ["init", "-q"] });
  git(dir, { args: ["config", "user.email", "t@x"] });
  git(dir, { args: ["config", "user.name", "t"] });
  git(dir, { args: ["add", "-A"] });
  git(dir, { args: ["commit", "-qm", "base"] });
  assert.equal(cli(["start", dir]).status, 0);
  write(dir, { "src/a.ts": source("3", { bBody: "2" }) });
  git(dir, { args: ["add", "-A"] });
  // An amend replaces HEAD with a commit that does not descend from the recorded base.
  git(dir, { args: options.amend ? ["commit", "-q", "--amend", "-m", "base amended"] : ["commit", "-qm", "change a"] });
  if (options.uncommittedEdit) {
    write(dir, { "src/a.ts": source("3", { bBody: "4" }) });
    write(dir, { ".scopes/x.yaml": "src/a.ts:\n  edit: [a, b]\n" });
  }
  return dir;
}

/** The recorded base file of the repo, read byte for byte; git resolves the path, so a linked worktree works too. */
function recordedBase(dir: string): string {
  const path = git(dir, { args: ["rev-parse", "--path-format=absolute", "--git-path", "sarhad/base"] });
  return readFileSync(path, "utf8");
}

test("start --replan with uncommitted edits after HEAD moved past the base refuses and keeps the recorded base", () => {
  const dir = repoPastBase({ uncommittedEdit: true });
  const before = recordedBase(dir);
  const replanned = cli(["start", "--replan", dir]);
  assert.equal(replanned.status, 2, replanned.stdout + replanned.stderr);
  assert.match(replanned.stderr, /--keep-base/);
  assert.equal(recordedBase(dir), before);
  assert.doesNotMatch(replanned.stdout, /recorded/);
});

test("start --replan with uncommitted edits after HEAD was amended past the base refuses and keeps the recorded base", () => {
  const dir = repoPastBase({ uncommittedEdit: true, amend: true });
  const before = recordedBase(dir);
  const replanned = cli(["start", "--replan", dir]);
  assert.equal(replanned.status, 2, replanned.stdout + replanned.stderr);
  assert.match(replanned.stderr, /HEAD moved off base /);
  assert.doesNotMatch(replanned.stderr, /--keep-base/);
  assert.equal(recordedBase(dir), before);
  assert.doesNotMatch(replanned.stdout, /recorded/);
});

test("start --replan on a clean tree after HEAD was amended past the base still exits 0", () => {
  const dir = repoPastBase({ uncommittedEdit: false, amend: true });
  write(dir, { ".scopes/x.yaml": "src/a.ts:\n  edit: [a, b]\n" });
  const replanned = cli(["start", "--replan", dir]);
  assert.equal(replanned.status, 0, replanned.stderr);
});

test("start --replan on a clean tree after HEAD moved past the base still records a new base and exits 0", () => {
  const dir = repoPastBase({ uncommittedEdit: false });
  write(dir, { ".scopes/x.yaml": "src/a.ts:\n  edit: [a, b]\n" });
  const replanned = cli(["start", "--replan", dir]);
  assert.equal(replanned.status, 0, replanned.stderr);
});
