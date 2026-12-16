// The add-pattern sentence an implement chunk carries counts in the budget.
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { tmpdir } from "node:os";

const CLI = fileURLToPath(new URL("../cli.ts", import.meta.url));

function repoWithSpreadFiles(): string {
  const repo = mkdtempSync(join(tmpdir(), "sarhad-budget-notes-"));
  const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
  spawnSync("git", ["init", "-q", "-b", "main"], { cwd: repo, env });
  mkdirSync(join(repo, "src"));
  for (let file = 0; file < 12; file++) {
    let text = "";
    for (let index = 0; index < 8; index++) {
      const body = "  const a = value * 2;\n".repeat(3 + ((file * 7 + index * 3) % 9));
      text += `/** Doc ${index}. */\nexport function fn${file}x${index}(value: number): number {\n${body}  return a;\n}\n\n`;
    }
    writeFileSync(join(repo, "src", `f${file}.ts`), text);
  }
  spawnSync("git", ["add", "-A"], { cwd: repo, env });
  spawnSync("git", ["commit", "-qm", "base"], { cwd: repo, env });
  return repo;
}

test("split implement: no chunk runs over --max-tokens when every unit fits (add-pattern lines are budgeted)", () => {
  const repo = repoWithSpreadFiles();
  const run = spawnSync(process.execPath, [CLI, "split", "implement", "--max-tokens", "400", "--json"], { cwd: repo, encoding: "utf8", timeout: 60_000 });
  const result: { warnings: string[] } = JSON.parse(run.stdout);
  assert.deepEqual(result.warnings.filter((warning) => /tokens, over --max-tokens/.test(warning)), []);
});
