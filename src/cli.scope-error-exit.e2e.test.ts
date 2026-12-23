// check exits 1 on a scope ERROR on a file the base does not hold, whether it is planned or was added since start.
import { after, test } from "node:test";
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";

const CLI = fileURLToPath(new URL("./cli.ts", import.meta.url));
const dirs: string[] = [];
after(() => { for (const dir of dirs) rmSync(dir, { recursive: true, force: true }); });

interface GitOptions { args: string[] }
function git(cwd: string, options: GitOptions): void {
  const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
  const result = spawnSync("git", options.args, { cwd, encoding: "utf8", env, timeout: 60_000 });
  assert.equal(result.status, 0, result.stderr);
}

interface FileOptions { name: string; text: string }
function put(root: string, options: FileOptions): void {
  mkdirSync(dirname(join(root, options.name)), { recursive: true });
  writeFileSync(join(root, options.name), options.text);
}

function run(args: string[]) {
  return spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", timeout: 60_000 });
}

interface StartedOptions { alpha: string; beta: string }
/** A started repo that holds src/a.ts, under the two agents' scopes. */
function started(options: StartedOptions): string {
  const root = mkdtempSync(join(tmpdir(), "sarhad-scope-error-"));
  dirs.push(root);
  put(root, { name: "src/a.ts", text: "export function foo() { return 1; }\n" });
  put(root, { name: ".scopes/alpha.yaml", text: options.alpha });
  put(root, { name: ".scopes/beta.yaml", text: options.beta });
  git(root, { args: ["init", "-q", "-b", "main"] });
  git(root, { args: ["add", "-A"] });
  git(root, { args: ["commit", "-qm", "base"] });
  const begun = run(["start", root]);
  assert.equal(begun.status, 0, begun.stderr);
  return root;
}

const SHARED = "src/*.ts: { edit: [foo], add: true }\n";
const NEW_FILE_ERROR = { level: "ERROR", file: "src/new.ts", agents: ["alpha", "beta"], message: "alpha and beta both edit foo" };

test("check exits 1 and lists the scope ERROR on a file added since the base, untracked or committed", () => {
  const root = started({ alpha: SHARED, beta: SHARED });
  put(root, { name: "src/new.ts", text: "export function foo() { return 2; }\n" });
  const untracked = run(["check", root]);
  assert.equal(untracked.status, 1, untracked.stdout);
  assert.match(untracked.stdout, /^ERROR src\/new\.ts: alpha and beta both edit foo$/m);
  assert.match(untracked.stdout, /^result: 0 CREEP, 0 new errors, 1 scope ERROR$/m);
  git(root, { args: ["add", "-A"] });
  git(root, { args: ["commit", "-qm", "new"] });
  const committed = run(["check", "--json", root]);
  assert.equal(committed.status, 1, committed.stderr);
  const report: { scopeErrors: unknown[]; exit: number } = JSON.parse(committed.stdout);
  assert.deepEqual(report.scopeErrors, [NEW_FILE_ERROR]);
  assert.equal(report.exit, 1);
});

test("check exits 1 on the scope ERROR at a file's new name", () => {
  const root = started({ alpha: "src/*.ts: any\n", beta: "src/new.ts: { edit: [foo] }\n" });
  renameSync(join(root, "src/a.ts"), join(root, "src/new.ts"));
  const checked = run(["check", root]);
  assert.equal(checked.status, 1, checked.stdout);
  assert.match(checked.stdout, /^ERROR src\/new\.ts: alpha's any scope overlaps beta's$/m);
});

test("check names a planned file's scope ERROR once, before and after the file is there", () => {
  const root = started({ alpha: "src/new.ts: { edit: [foo] }\n", beta: "src/new.ts: { edit: [foo] }\n" });
  assert.equal(run(["check", root]).status, 1);
  put(root, { name: "src/new.ts", text: "export const bar = 1;\n" });
  const checked = run(["check", "--json", root]);
  const report: { scopeErrors: unknown[] } = JSON.parse(checked.stdout);
  assert.deepEqual(report.scopeErrors, [NEW_FILE_ERROR]);
});

test("check exits 0 when scopes collide only on a file the base holds, or not at all on the added file", () => {
  const held = started({ alpha: SHARED, beta: SHARED });
  put(held, { name: "src/a.ts", text: "export function foo() { return 2; }\n" });
  assert.equal(run(["check", held]).status, 0);
  const apart = started({ alpha: "src/*.ts: { edit: [foo], add: true }\n", beta: "src/*.ts: { edit: [bar] }\n" });
  put(apart, { name: "src/new.ts", text: "export function baz() { return 2; }\n" });
  assert.equal(run(["check", apart]).status, 0);
});
