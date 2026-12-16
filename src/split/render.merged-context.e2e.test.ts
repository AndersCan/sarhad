// An interface sharing a work function's name (declaration merging) still shows as context.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { tmpdir } from "node:os";

const CLI = fileURLToPath(new URL("../cli.ts", import.meta.url));
const ENV = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };

const SOURCE = `export function Foo(value: number): Foo {
  throw new Error("skeleton-notimplemented");
}

export const other = 1;

/** The shape. */
export interface Foo {
  x: number;
  y: number;
}

export function use(value: number): number {
  throw new Error("skeleton-notimplemented");
  return Foo(value).x;
}
`;

test("split implement --match: an interface merged with a work function of its name is still shown as context", () => {
  const repo = mkdtempSync(join(tmpdir(), "sarhad-merged-context-"));
  spawnSync("git", ["init", "-q", "-b", "main"], { cwd: repo, env: ENV });
  mkdirSync(join(repo, "src"));
  writeFileSync(join(repo, "src", "a.ts"), SOURCE);
  spawnSync("git", ["add", "-A"], { cwd: repo, env: ENV });
  spawnSync("git", ["commit", "-qm", "skeleton"], { cwd: repo, env: ENV });
  const out = mkdtempSync(join(tmpdir(), "sarhad-merged-context-out-"));
  const args = [CLI, "split", "implement", ".", "--match", "skeleton-notimplemented", "--max-tokens", "2000", "--out", out];
  const run = spawnSync(process.execPath, args, { cwd: repo, encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  const chunk = readFileSync(join(out, "chunk-01.md"), "utf8");
  assert.match(chunk, /export interface Foo \{/, chunk);
});
