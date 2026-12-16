// Overload signatures a chunk shows as work do not come back in a Context block of the same chunk.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { tmpdir } from "node:os";

const CLI = fileURLToPath(new URL("../cli.ts", import.meta.url));
const ENV = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };

const SOURCE = `/** Formats a value. */
export function fmt(value: string): string;
export function fmt(value: number): string;
export function fmt(value: unknown): string {
  throw new Error("skeleton-notimplemented");
}

export function twice(value: number): string {
  throw new Error("skeleton-notimplemented");
  return fmt(value) + fmt(value);
}
`;

test("split implement --match: a chunk shows each overload signature once, not again as context", () => {
  const repo = mkdtempSync(join(tmpdir(), "sarhad-overload-context-"));
  spawnSync("git", ["init", "-q", "-b", "main"], { cwd: repo, env: ENV });
  mkdirSync(join(repo, "src"));
  writeFileSync(join(repo, "src", "over.ts"), SOURCE);
  spawnSync("git", ["add", "-A"], { cwd: repo, env: ENV });
  spawnSync("git", ["commit", "-qm", "skeleton"], { cwd: repo, env: ENV });
  const out = mkdtempSync(join(tmpdir(), "sarhad-overload-context-out-"));
  const args = [CLI, "split", "implement", ".", "--match", "skeleton-notimplemented", "--max-tokens", "2000", "--out", out];
  const run = spawnSync(process.execPath, args, { cwd: repo, encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  const chunk = readFileSync(join(out, "chunk-01.md"), "utf8");
  const shown = chunk.split("\n").filter((line) => line === "export function fmt(value: string): string;");
  assert.equal(shown.length, 1, chunk);
});
