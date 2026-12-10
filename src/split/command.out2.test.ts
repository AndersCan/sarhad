import { existsSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { tmpdir } from "node:os";

const CLI = fileURLToPath(new URL("../cli.ts", import.meta.url));

interface SarhadOptions {
  args: string[];
}

function sarhad(cwd: string, options: SarhadOptions) {
  return spawnSync(process.execPath, [CLI, ...options.args], { encoding: "utf8", cwd, timeout: 60_000 });
}

function repoWith(files: Record<string, string>): string {
  const repo = mkdtempSync(join(tmpdir(), "sarhad-split-"));
  const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
  spawnSync("git", ["init", "-q", "-b", "main"], { cwd: repo, env });
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(repo, path, ".."), { recursive: true });
    writeFileSync(join(repo, path), text);
  }
  spawnSync("git", ["add", "-A"], { cwd: repo, env });
  spawnSync("git", ["commit", "-qm", "base"], { cwd: repo, env });
  return repo;
}

test("sarhad#89: --out under a link to nothing is refused in words, not with a raw ENOENT", () => {
  const repo = repoWith({ "f.ts": "export function f() {\n  return 1;\n}\n" });
  const nowhere = join(repo, "nowhere");
  symlinkSync(nowhere, join(repo, "dangling"));

  const run = sarhad(repo, { args: ["split", "review", "--max-tokens", "500", "--out", "dangling/sub"] });
  assert.equal(run.status, 2, run.stderr);
  assert.equal(run.stdout, "");
  assert.match(run.stderr, /--out dangling\/sub: .*dangling is a link to nothing; give a folder/);
  assert.doesNotMatch(run.stderr, /ENOENT|ENOTDIR/);
  assert.equal(existsSync(nowhere), false, "nothing is made at the link's target");
});
