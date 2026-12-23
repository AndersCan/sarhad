import { after, test } from "node:test";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";

const CLI = fileURLToPath(new URL("./cli.ts", import.meta.url));
const IDENTITY: NodeJS.ProcessEnv = { ...process.env, GIT_AUTHOR_NAME: "d", GIT_AUTHOR_EMAIL: "d@e.x", GIT_COMMITTER_NAME: "d", GIT_COMMITTER_EMAIL: "d@e.x" };
const dirs: string[] = [];
after(() => { for (const dir of dirs) rmSync(dir, { recursive: true, force: true }); });

interface GitOptions { args: string[] }
function git(cwd: string, options: GitOptions): void {
  const done = spawnSync("git", options.args, { cwd, env: IDENTITY, encoding: "utf8" });
  assert.equal(done.status, 0, done.stderr);
}

interface RunOptions { cwd: string }
function run(args: string[], options: RunOptions) { return spawnSync(process.execPath, [CLI, ...args], { cwd: options.cwd, env: IDENTITY, encoding: "utf8", timeout: 120_000 }); }

interface RepoOptions {
  files: Record<string, string | Buffer>;
  scopes: string;
  // Runs once the base commit is made, before start.
  setup?: (dir: string) => void;
}

/** A repo with a base commit and a started sarhad, ready for an edit. */
function started(options: RepoOptions): string {
  const dir = mkdtempSync(join(tmpdir(), "sarhad-changed-file-"));
  dirs.push(dir);
  for (const [name, body] of Object.entries(options.files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), body);
  }
  mkdirSync(join(dir, ".scopes"));
  writeFileSync(join(dir, ".scopes", "m.yaml"), options.scopes);
  git(dir, { args: ["init", "-q", "-b", "main", "."] });
  git(dir, { args: ["add", "-A"] });
  git(dir, { args: ["commit", "-qm", "base"] });
  options.setup?.(dir);
  const begun = run(["start", dir], { cwd: dir });
  const begunOutput = begun.stdout + begun.stderr;
  assert.equal(begun.status, 0, `start: ${begunOutput}`);
  return dir;
}

interface CreepOptions { file: string }
function assertCreep(dir: string, options: CreepOptions): void {
  const checked = run(["check", dir], { cwd: dir });
  const output = checked.stdout + checked.stderr;
  assert.equal(checked.status, 1, `check should report CREEP: ${output}`);
  assert.ok(checked.stdout.includes(options.file), `check stdout: ${checked.stdout}`);
}

function assertClean(dir: string): void {
  const checked = run(["check", dir], { cwd: dir });
  const output = checked.stdout + checked.stderr;
  assert.equal(checked.status, 0, `check: ${output}`);
}

const UNCLAIMED = "src/mine.ts: any\n";

test("check: a non-UTF-8 byte change in an unclaimed file is CREEP", () => {
  const dir = started({ files: { "src/a.bin": Buffer.from([0xe9, 0x0a]) }, scopes: UNCLAIMED });
  writeFileSync(join(dir, "src/a.bin"), Buffer.from([0xe8, 0x0a]));
  assertCreep(dir, { file: "src/a.bin" });
});

test("check: a chmod +x of an unclaimed file is CREEP", () => {
  const dir = started({ files: { "src/a.sh": "run\n" }, scopes: UNCLAIMED });
  chmodSync(join(dir, "src/a.sh"), 0o755);
  assertCreep(dir, { file: "src/a.sh" });
});

test("check: a chmod +x of a file its scope allows is clean", () => {
  const dir = started({ files: { "src/a.sh": "run\n" }, scopes: "src/a.sh: any\n" });
  chmodSync(join(dir, "src/a.sh"), 0o755);
  assertClean(dir);
});

test("check: a regular file replaced by a symlink with the same text is CREEP", () => {
  const dir = started({ files: { "src/a.txt": "t" }, scopes: UNCLAIMED });
  rmSync(join(dir, "src/a.txt"));
  symlinkSync("t", join(dir, "src/a.txt"));
  assertCreep(dir, { file: "src/a.txt" });
});

test("check: a git-ignored file force-added after base is CREEP", () => {
  const dir = started({ files: { ".gitignore": "dist/\n" }, scopes: UNCLAIMED });
  mkdirSync(join(dir, "dist"));
  writeFileSync(join(dir, "dist/a.txt"), "x\n");
  git(dir, { args: ["add", "-f", "dist/a.txt"] });
  git(dir, { args: ["commit", "-qm", "force"] });
  assertCreep(dir, { file: "dist/a.txt" });
});

test("check: a tracked git-ignored folder replaced by a file is CREEP, not an error", () => {
  const dir = started({ files: { ".gitignore": "dist\n", "src/a.ts": "" }, scopes: UNCLAIMED, setup: (repo) => {
    mkdirSync(join(repo, "dist"));
    writeFileSync(join(repo, "dist/a.txt"), "x\n");
    git(repo, { args: ["add", "-f", "dist/a.txt"] });
    git(repo, { args: ["commit", "-qm", "dist"] });
  } });
  rmSync(join(dir, "dist"), { recursive: true });
  writeFileSync(join(dir, "dist"), "y\n");
  assertCreep(dir, { file: "dist/a.txt" });
});

test("check: core.autocrlf does not turn an untouched multi-line string of a claimed entity into CREEP", () => {
  const dir = started({
    files: { "src/a.ts": "export function a() {\n  return `l1\nl2`;\n}\n\nexport function b() {\n  return 1;\n}\n" },
    scopes: "src/a.ts: {edit: [b]}\n",
    setup: (d) => git(d, { args: ["config", "core.autocrlf", "true"] }),
  });
  writeFileSync(join(dir, "src/a.ts"), "export function a() {\r\n  return `l1\r\nl2`;\r\n}\r\n\r\nexport function b() {\r\n  return 2;\r\n}\r\n");
  assertClean(dir);
});

test("check: core.safecrlf=true does not make check fail on CRLF lines of an in-scope file", () => {
  const dir = started({
    files: { "src/a.ts": "export const a = 1;\n" },
    scopes: "src/a.ts: any\n",
    setup: (d) => {
      git(d, { args: ["config", "core.autocrlf", "true"] });
      git(d, { args: ["config", "core.safecrlf", "true"] });
    },
  });
  writeFileSync(join(dir, "src/a.ts"), "export const a = 2;\r\n");
  assertClean(dir);
});

test("check: a submodule bumped after base is CREEP when its .gitmodules says ignore = all", () => {
  const sub = mkdtempSync(join(tmpdir(), "sarhad-changed-file-sub-"));
  dirs.push(sub);
  git(sub, { args: ["init", "-q", "-b", "main", "."] });
  writeFileSync(join(sub, "x.txt"), "1\n");
  git(sub, { args: ["add", "-A"] });
  git(sub, { args: ["commit", "-qm", "s1"] });
  const dir = started({
    files: { "src/a.ts": "export const n = 1;\n" },
    scopes: UNCLAIMED,
    setup: (d) => {
      git(d, { args: ["-c", "protocol.file.allow=always", "submodule", "add", "-q", sub, "vendor/sub"] });
      git(d, { args: ["config", "-f", ".gitmodules", "submodule.vendor/sub.ignore", "all"] });
      git(d, { args: ["add", "-A"] });
      git(d, { args: ["commit", "-qm", "submodule"] });
    },
  });
  const inside = join(dir, "vendor/sub");
  writeFileSync(join(inside, "x.txt"), "2\n");
  git(inside, { args: ["commit", "-qam", "s2"] });
  assertCreep(dir, { file: "vendor/sub" });
});

test("check: entities swapped in an unclaimed file are CREEP", () => {
  const dir = started({
    files: { "src/mine.ts": "export function a() {\n  return 1;\n}\n\nexport function b() {\n  return 2;\n}\n" },
    scopes: "src/other.ts: any\n",
  });
  writeFileSync(join(dir, "src/mine.ts"), "export function b() {\n  return 2;\n}\n\nexport function a() {\n  return 1;\n}\n");
  assertCreep(dir, { file: "src/mine.ts" });
});

test("check: entities swapped in a file its scope allows are clean", () => {
  const dir = started({
    files: { "src/mine.ts": "export function a() {\n  return 1;\n}\n\nexport function b() {\n  return 2;\n}\n" },
    scopes: "src/mine.ts: any\n",
  });
  writeFileSync(join(dir, "src/mine.ts"), "export function b() {\n  return 2;\n}\n\nexport function a() {\n  return 1;\n}\n");
  assertClean(dir);
});

test("split review: a mode-only change is listed without an error", () => {
  const dir = started({ files: { "src/a.sh": "run\n" }, scopes: "src/a.sh: any\n" });
  chmodSync(join(dir, "src/a.sh"), 0o755);
  const split = run(["split", "review", dir, "--max-tokens", "100000"], { cwd: dir });
  const output = split.stdout + split.stderr;
  assert.equal(split.status, 0, `split review: ${output}`);
  assert.ok(split.stdout.includes("src/a.sh"), `split review stdout: ${split.stdout}`);
});

test("split review: a diff driver with a textconv does not hide a change", () => {
  const dir = started({ files: { "src/a.ts": "export const n = 1; // one\n", ".gitattributes": "*.ts diff=short\n" }, scopes: "src/a.ts: any\n" });
  git(dir, { args: ["config", "diff.short.textconv", "sed s,//.*,,"] });
  writeFileSync(join(dir, "src/a.ts"), "export const n = 1; // two\n");
  const split = run(["split", "review", dir, "--max-tokens", "100000"], { cwd: dir });
  assert.equal(split.status, 0, `split review: ${split.stdout + split.stderr}`);
  assert.ok(split.stdout.includes("src/a.ts"), `split review stdout: ${split.stdout}`);
});
