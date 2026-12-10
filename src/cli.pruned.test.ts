// `check` after git gc prunes the snapshot commit that `start` recorded as the base.
import { after, test } from "node:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";

const CLI = fileURLToPath(new URL("./cli.ts", import.meta.url));
const dirs: string[] = [];
after(() => { for (const dir of dirs) rmSync(dir, { recursive: true, force: true }); });

interface RunOptions { args: string[]; cwd: string }
function run(cmd: string, options: RunOptions) {
  return spawnSync(cmd, options.args, { cwd: options.cwd, encoding: "utf8", timeout: 60_000 });
}

test("sarhad#25: check after gc prunes the recorded base exits 2 with a sarhad line that says what to do", () => {
  const dir = mkdtempSync(join(tmpdir(), "sarhad-pruned-"));
  dirs.push(dir);
  writeFileSync(join(dir, "a.ts"), "export const a = 1;\n");
  for (const args of [["init", "-q"], ["config", "user.email", "t@x"], ["config", "user.name", "t"], ["add", "-A"], ["commit", "-qm", "base"]]) {
    assert.equal(run("git", { args, cwd: dir }).status, 0);
  }
  writeFileSync(join(dir, "dirty.ts"), "export const d = 2;\n");
  assert.equal(run(process.execPath, { args: [CLI, "start", dir], cwd: dir }).status, 0);
  writeFileSync(join(dir, "z.ts"), "export const z = 3;\n");
  assert.equal(run("git", { args: ["reflog", "expire", "--expire=now", "--all"], cwd: dir }).status, 0);
  assert.equal(run("git", { args: ["gc", "-q", "--prune=now"], cwd: dir }).status, 0);

  const result = run(process.execPath, { args: [CLI, "check", dir], cwd: dir });
  assert.equal(result.status, 2, result.stderr);
  const line = result.stderr.split("\n").find((text) => text.startsWith("sarhad:")) ?? "";
  assert.match(line, /^sarhad: recorded base [0-9a-f]{12} cannot be read \(pruned by git gc\?\); commit or discard the changes, delete .+\/base and run 'sarhad start .+' again$/);
  assert.doesNotMatch(result.stderr, /fatal:/);
});
