// `sarhad split conflict --help` prints the conflict mode's help and exits 0.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const CLI = fileURLToPath(new URL("./cli.ts", import.meta.url));

test("split conflict --help: exit 0 and the conflict usage line first", () => {
  const result = spawnSync(process.execPath, [CLI, "split", "conflict", "--help"], { encoding: "utf8", timeout: 60_000 });
  assert.equal(result.status, 0, result.stderr);
  assert.ok(
    result.stdout.startsWith("usage: sarhad split conflict [<repo>] --max-tokens <n> [--path <glob>]... [--out <dir>] [--name <prefix>] [--json]\n"),
    result.stdout.split("\n")[0],
  );
});
