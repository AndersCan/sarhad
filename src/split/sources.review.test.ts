import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { EMPTY_POLICY } from "./tiers.ts";
import { join } from "node:path";
import { reviewUnits } from "./sources.ts";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { tmpdir } from "node:os";

interface GitOptions {
  cwd: string;
  args: string[];
}

function git(options: GitOptions): string {
  const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
  return spawnSync("git", options.args, { cwd: options.cwd, encoding: "utf8", timeout: 60_000, env }).stdout.trim();
}

function repoWith(files: Record<string, string>): string {
  const repo = mkdtempSync(join(tmpdir(), "sarhad-sources-"));
  git({ cwd: repo, args: ["init", "-q", "-b", "main"] });
  write(repo, files);
  git({ cwd: repo, args: ["add", "-A"] });
  git({ cwd: repo, args: ["commit", "-qm", "base"] });
  return repo;
}

function write(repo: string, files: Record<string, string>): void {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(repo, path, ".."), { recursive: true });
    writeFileSync(join(repo, path), text);
  }
}

test("review: a subdirectory as repo still covers the whole repository", async () => {
  const repo = repoWith({ "sub/a.ts": "export const a = 1;\n", "b.ts": "export const b = 1;\n" });
  write(repo, { "b.ts": "export const b = 2;\n" });
  git({ cwd: repo, args: ["commit", "-qam", "change b"] });
  write(repo, { "sub/a.ts": "export const a = 2;\n", "c.ts": "export const c = 1;\n" });
  const units = await reviewUnits(join(repo, "sub"), { patterns: [], policy: EMPTY_POLICY, base: "HEAD~1" });
  assert.deepEqual([...new Set(units.map((unit) => unit.file))].sort(), ["b.ts", "c.ts", "sub/a.ts"]);
});
