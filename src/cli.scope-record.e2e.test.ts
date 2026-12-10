// Re-running start on the same base after fixing a broken scope file: the unparseable record is replaced, so check runs.
import { after, test } from "node:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";

const CLI = fileURLToPath(new URL("./cli.ts", import.meta.url));
const dirs: string[] = [];
after(() => { for (const dir of dirs) rmSync(dir, { recursive: true, force: true }); });

function cli(args: string[]) {
  return spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", timeout: 60_000 });
}

interface GitOptions { args: string[] }

function git(dir: string, options: GitOptions): void {
  const result = spawnSync("git", options.args, { cwd: dir, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
}

test("sarhad: start on the same base replaces a scope record that does not parse, so check exits 0", () => {
  const dir = mkdtempSync(join(tmpdir(), "sarhad-scope-record-"));
  dirs.push(dir);
  mkdirSync(join(dir, ".scopes"));
  writeFileSync(join(dir, ".scopes", "agentA.yaml"), "a.ts: [\n");
  writeFileSync(join(dir, "a.ts"), "export const a = 1;\n");
  git(dir, { args: ["init", "-q"] });
  git(dir, { args: ["config", "user.email", "t@x"] });
  git(dir, { args: ["config", "user.name", "t"] });
  git(dir, { args: ["add", "-A"] });
  git(dir, { args: ["commit", "-qm", "base"] });

  assert.equal(cli(["start", dir]).status, 0);
  writeFileSync(join(dir, ".scopes", "agentA.yaml"), "a.ts: any\n");
  const restarted = cli(["start", dir]);
  assert.equal(restarted.status, 0, restarted.stderr);

  const checked = cli(["check", dir]);
  assert.equal(checked.status, 0, checked.stderr || checked.stdout);
  assert.match(checked.stdout, /result: clean/);
});
