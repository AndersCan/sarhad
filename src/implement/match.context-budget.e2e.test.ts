// A unit whose context alone would take it over the budget drops the context rather than repeat it on every part.
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { tmpdir } from "node:os";

const CLI = fileURLToPath(new URL("../cli.ts", import.meta.url));

function repoWithBigContext(): string {
  const repo = mkdtempSync(join(tmpdir(), "sarhad-context-budget-"));
  const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
  spawnSync("git", ["init", "-q", "-b", "main"], { cwd: repo, env });
  mkdirSync(join(repo, "src"));
  const fields = Array.from({ length: 120 }, (_, index) => `  field${index}: number;`).join("\n");
  const steps = Array.from({ length: 20 }, (_, index) => `  const step${index} = config.field${index} + 1;`).join("\n");
  const text = `export interface Config {\n${fields}\n}\n\nexport function run(config: Config): number {\n${steps}\n  throw new Error("skeleton-notimplemented");\n}\n`;
  writeFileSync(join(repo, "src", "a.ts"), text);
  spawnSync("git", ["add", "-A"], { cwd: repo, env });
  spawnSync("git", ["commit", "-qm", "base"], { cwd: repo, env });
  return repo;
}

test("split implement --match: a stub whose context is over the budget is not cut into chunks that are each over --max-tokens", () => {
  const repo = repoWithBigContext();
  const args = [CLI, "split", "implement", "--match", "skeleton-notimplemented", "--max-tokens", "500", "--json"];
  const run = spawnSync(process.execPath, args, { cwd: repo, encoding: "utf8", timeout: 60_000 });
  const result: { chunks: unknown[]; warnings: string[] } = JSON.parse(run.stdout);
  const over = result.warnings.filter((warning) => /tokens, over --max-tokens/.test(warning));
  assert.deepEqual(over, [], `${result.chunks.length} chunks for one 22-line stub`);
});
