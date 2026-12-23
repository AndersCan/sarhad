// A tsconfig.json the base commit does not hold: the base is compiled with the working tree's one.
import { after, test } from "node:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";

const CLI = fileURLToPath(new URL("./cli.ts", import.meta.url));
const TSCONFIG = '{"include":["src"]}\n';
const dirs: string[] = [];
after(() => { for (const dir of dirs) rmSync(dir, { recursive: true, force: true }); });

interface GitOptions { args: string[] }
function git(cwd: string, options: GitOptions): void {
  const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
  const result = spawnSync("git", options.args, { cwd, encoding: "utf8", env, timeout: 60_000 });
  assert.equal(result.status, 0, result.stderr);
}

interface SarhadOptions { args: string[] }
function sarhad(cwd: string, options: SarhadOptions) {
  return spawnSync(process.execPath, [CLI, ...options.args], { cwd, encoding: "utf8", timeout: 120_000 });
}

interface StartedOptions { files: Record<string, string> }
/** A started repo whose src/old.ts already holds a type error. */
function started(options: StartedOptions): string {
  const root = mkdtempSync(join(tmpdir(), "sarhad-added-tsconfig-"));
  dirs.push(root);
  const files = { ".scopes/m.yaml": "src/a.ts: any\ntsconfig.json: any\n", "src/a.ts": "export const a: number = 1;\n", "src/old.ts": 'export const old: number = "bad";\n', ...options.files };
  for (const folder of [".scopes", "src"]) mkdirSync(join(root, folder));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(root, name), text);
  git(root, { args: ["init", "-q", "-b", "main"] });
  git(root, { args: ["add", "-A"] });
  git(root, { args: ["commit", "-qm", "base"] });
  const begun = sarhad(root, { args: ["start", root] });
  assert.equal(begun.status, 0, begun.stderr);
  return root;
}

test("check: a tsconfig.json added after start is clean, and an error the base already had is not new", () => {
  const root = started({ files: {} });
  writeFileSync(join(root, "tsconfig.json"), TSCONFIG);
  const checked = sarhad(root, { args: ["check", root] });
  assert.equal(checked.status, 0, checked.stdout + checked.stderr);
  assert.match(checked.stdout, /tsc: \+0 errors/);
  assert.doesNotMatch(checked.stdout, /API changed/);
});

test("check: with a tsconfig.json added after start, an edit's error is new", () => {
  const root = started({ files: {} });
  writeFileSync(join(root, "tsconfig.json"), TSCONFIG);
  writeFileSync(join(root, "src/a.ts"), 'export const a: number = "x";\n');
  const checked = sarhad(root, { args: ["check", root] });
  assert.equal(checked.status, 1, checked.stdout + checked.stderr);
  assert.match(checked.stdout, /tsc: \+1 error {2}src\/a\.ts:1 TS2322/);
});

test("check: an error in the added tsconfig.json itself is new", () => {
  const root = started({ files: {} });
  writeFileSync(join(root, "tsconfig.json"), '{"include":["src"],"compilerOptions":{"nope":true}}\n');
  const checked = sarhad(root, { args: ["check", root] });
  assert.equal(checked.status, 1, checked.stdout + checked.stderr);
  assert.match(checked.stdout, /tsconfig\.json:1 TS5023/);
});

test("rebase: a git-ignored tsconfig.json does not stop it, and old errors stay old", () => {
  const root = started({ files: { ".gitignore": "tsconfig.json\n", "tsconfig.json": TSCONFIG } });
  git(root, { args: ["checkout", "-qb", "feat"] });
  git(root, { args: ["checkout", "-q", "main"] });
  writeFileSync(join(root, "up.txt"), "up\n");
  git(root, { args: ["add", "-A"] });
  git(root, { args: ["commit", "-qm", "up"] });
  git(root, { args: ["checkout", "-q", "feat"] });
  writeFileSync(join(root, "src/a.ts"), "export const a: number = 2;\n");
  git(root, { args: ["commit", "-qam", "edit"] });
  git(root, { args: ["rebase", "-q", "main"] });
  const moved = sarhad(root, { args: ["rebase", "main", root] });
  assert.equal(moved.status, 0, moved.stdout + moved.stderr);
  const checked = sarhad(root, { args: ["check", root] });
  assert.equal(checked.status, 0, checked.stdout + checked.stderr);
});

test("check: a tracked node_modules is used as committed when the base is rebuilt", () => {
  const root = started({ files: {} });
  mkdirSync(join(root, "node_modules"));
  writeFileSync(join(root, "node_modules/x.txt"), "x\n");
  git(root, { args: ["add", "-f", "-A"] });
  git(root, { args: ["commit", "-qm", "modules"] });
  assert.equal(sarhad(root, { args: ["start", root] }).status, 0);
  writeFileSync(join(root, "tsconfig.json"), TSCONFIG);
  const checked = sarhad(root, { args: ["check", root] });
  assert.equal(checked.status, 0, checked.stdout + checked.stderr);
});
