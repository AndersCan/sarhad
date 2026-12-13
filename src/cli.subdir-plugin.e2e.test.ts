// `check` after `start` given a subfolder without a tsconfig: the type checker still runs from the repo root.
import { after, test } from "node:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";

const CLI = fileURLToPath(new URL("./cli.ts", import.meta.url));

const dirs: string[] = [];
after(() => { for (const dir of dirs) rmSync(dir, { recursive: true, force: true }); });

interface RunOptions { cwd: string }
interface GitOptions { cwd: string; args: string[] }

function run(args: string[], options: RunOptions) {
  return spawnSync(process.execPath, [CLI, ...args], { cwd: options.cwd, encoding: "utf8", timeout: 120_000 });
}

function git(options: GitOptions) {
  const result = spawnSync("git", options.args, { cwd: options.cwd, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
}

test("check after start in a subfolder without a tsconfig still runs tsc from the root", () => {
  const dir = mkdtempSync(join(tmpdir(), "sarhad-subdir-plugin-"));
  dirs.push(dir);
  mkdirSync(join(dir, "src"));
  mkdirSync(join(dir, "docs"));
  writeFileSync(join(dir, "tsconfig.json"), `{ "compilerOptions": { "strict": true }, "include": ["src"] }\n`);
  writeFileSync(join(dir, "src/a.ts"), `export const n: number = 1;\n`);
  writeFileSync(join(dir, "docs/readme.md"), `# notes\n`);
  git({ cwd: dir, args: ["init", "-q", "."] });
  git({ cwd: dir, args: ["config", "user.email", "dev@example.com"] });
  git({ cwd: dir, args: ["config", "user.name", "dev"] });
  git({ cwd: dir, args: ["add", "-A"] });
  git({ cwd: dir, args: ["commit", "-qm", "initial"] });

  const started = run(["start", join(dir, "docs")], { cwd: dir });
  assert.equal(started.status, 0, started.stderr);

  writeFileSync(join(dir, "src/a.ts"), `export const n: number = "oops";\n`);
  git({ cwd: dir, args: ["add", "-A"] });
  git({ cwd: dir, args: ["commit", "-qm", "break the type"] });

  const checked = run(["check", dir], { cwd: dir });
  assert.match(checked.stdout, /tsc: \+1 errors\s+src\/a\.ts:1 TS2322/);
  assert.doesNotMatch(checked.stdout + checked.stderr, /no type check/);
});
