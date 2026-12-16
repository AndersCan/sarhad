// A stub too long for one chunk keeps a small context, shown beside every part.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { tmpdir } from "node:os";

const CLI = fileURLToPath(new URL("../cli.ts", import.meta.url));
const ENV = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };

function repoWithLongStub(): string {
  const repo = mkdtempSync(join(tmpdir(), "sarhad-context-kept-"));
  spawnSync("git", ["init", "-q", "-b", "main"], { cwd: repo, env: ENV });
  mkdirSync(join(repo, "src"));
  const steps = Array.from({ length: 40 }, (_, index) => `  const step${index} = point.x + ${index};`).join("\n");
  const text = `export interface Point {\n  x: number;\n  y: number;\n}\n\nexport function run(point: Point): number {\n${steps}\n  throw new Error("skeleton-notimplemented");\n}\n`;
  writeFileSync(join(repo, "src", "a.ts"), text);
  spawnSync("git", ["add", "-A"], { cwd: repo, env: ENV });
  spawnSync("git", ["commit", "-qm", "skeleton"], { cwd: repo, env: ENV });
  return repo;
}

test("split implement --match: a stub cut into parts still shows the small interface it names", () => {
  const repo = repoWithLongStub();
  const out = mkdtempSync(join(tmpdir(), "sarhad-context-kept-out-"));
  const args = [CLI, "split", "implement", ".", "--match", "skeleton-notimplemented", "--max-tokens", "300", "--out", out];
  const run = spawnSync(process.execPath, args, { cwd: repo, encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  const chunks = readdirSync(out).filter((name) => name.endsWith(".md"));
  assert.ok(chunks.length > 1, run.stdout);
  const withContext = chunks.filter((name) => readFileSync(join(out, name), "utf8").includes("## Context in src/a.ts: Point"));
  assert.deepEqual(withContext, chunks, run.stdout);
});
