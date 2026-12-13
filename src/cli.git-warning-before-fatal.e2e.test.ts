// `check` when git warns before its fatal line: the message names the fatal line, not the warning.
import { after, test } from "node:test";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";

const CLI = fileURLToPath(new URL("./cli.ts", import.meta.url));
const dirs: string[] = [];
after(() => { for (const dir of dirs) rmSync(dir, { recursive: true, force: true }); });

test("a warning before git's fatal line is not what check reports", () => {
  const root = mkdtempSync(join(tmpdir(), "sarhad-git-warning-"));
  dirs.push(root);
  const bin = join(root, "bin");
  mkdirSync(bin);
  const folder = join(root, "folder");
  mkdirSync(folder);
  const fakeGit = join(bin, "git");
  writeFileSync(fakeGit, "#!/bin/sh\necho 'warning: unable to access /home/u/.config/git/config: Permission denied' >&2\necho 'fatal: detected dubious ownership in repository at /x' >&2\nexit 128\n");
  chmodSync(fakeGit, 0o755);
  const result = spawnSync(process.execPath, [CLI, "check", folder], {
    encoding: "utf8",
    timeout: 60_000,
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
  });
  assert.equal(result.status, 2);
  assert.equal(result.stderr.trimEnd().split("\n").length, 1);
  assert.match(result.stderr, /^sarhad: git: fatal: detected dubious ownership in repository at \/x$/m);
});
