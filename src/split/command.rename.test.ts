import { cpSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { tmpdir } from "node:os";

const CLI = fileURLToPath(new URL("../cli.ts", import.meta.url));

interface RunOptions { cwd: string }

function sarhad(args: string[], options: RunOptions) {
  return spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", cwd: options.cwd, timeout: 60_000 });
}

interface GitOptions { cwd: string }

function git(args: string[], options: GitOptions) {
  const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
  const run = spawnSync("git", args, { cwd: options.cwd, encoding: "utf8", timeout: 60_000, env });
  return run.stdout.trim();
}

function repoWith(files: Record<string, string>): string {
  const repo = mkdtempSync(join(tmpdir(), "sarhad-rename-"));
  git(["init", "-q", "-b", "main"], { cwd: repo });
  write(repo, files);
  git(["add", "-A"], { cwd: repo });
  git(["commit", "-qm", "base"], { cwd: repo });
  return repo;
}

function write(repo: string, files: Record<string, string>): void {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(repo, path, ".."), { recursive: true });
    writeFileSync(join(repo, path), text);
  }
}

interface JsonChunk { id: number; scope?: Record<string, unknown>; units: { file: string }[] }

test("sarhad#127: split implement puts a staged rename's old path in the chunk holding the new path, and the plan starts clean", () => {
  const repo = repoWith({ "src/a.ts": "export const a = 1;\n", "src/b.ts": "export const b = 2;\n" });
  git(["mv", "src/a.ts", "src/renamed.ts"], { cwd: repo });
  const out = mkdtempSync(join(tmpdir(), "sarhad-rename-out-"));
  const run = sarhad(["split", "implement", ".", "--max-tokens", "300", "--out", out, "--json"], { cwd: repo });
  assert.equal(run.status, 0, run.stderr);
  const chunks: JsonChunk[] = JSON.parse(run.stdout).chunks;
  const holder = chunks.find((chunk) => chunk.units.some((unit) => unit.file === "src/renamed.ts"));
  assert.ok(holder, "src/renamed.ts is in a chunk");
  assert.equal(holder.scope?.["src/a.ts"], "any", `scope of chunk ${holder.id}: ${JSON.stringify(holder.scope)}`);
  mkdirSync(join(repo, ".scopes"));
  for (const name of readdirSync(out).filter((file) => file.endsWith(".yaml"))) cpSync(join(out, name), join(repo, ".scopes", name));
  const scopes = sarhad(["scopes", "."], { cwd: repo });
  assert.equal(scopes.status, 0, scopes.stdout + scopes.stderr);
  const start = sarhad(["start", "."], { cwd: repo });
  assert.equal(start.status, 0, start.stdout + start.stderr);
});
