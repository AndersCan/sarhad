import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";

const CLI = fileURLToPath(new URL("./cli.ts", import.meta.url));
const dirs: string[] = [];
after(() => { for (const dir of dirs) rmSync(dir, { recursive: true, force: true }); });

function scratch(): string {
  const dir = mkdtempSync(join(tmpdir(), "sarhad-preflight-"));
  dirs.push(dir);
  return dir;
}

test("sarhad#45: a git warning before the not-a-repo fatal still names the folder", () => {
  const dir = scratch();
  const folder = join(dir, "nr");
  const home = join(dir, "home");
  mkdirSync(folder);
  mkdirSync(join(home, ".gitconfig"), { recursive: true });
  const env = { ...process.env, HOME: home, GIT_CEILING_DIRECTORIES: dir, XDG_CONFIG_HOME: join(dir, "xdg") };
  const run = spawnSync(process.execPath, [CLI, "check", folder], { encoding: "utf8", timeout: 60_000, env });
  assert.equal(run.status, 2);
  assert.equal(run.stderr.trim().split("\n").at(-1), `sarhad: ${folder} is not inside a git repository`);
});

test("sarhad#100: git killed by a signal with no output names the signal, not 'exit null'", () => {
  const dir = scratch();
  const bin = join(dir, "bin");
  const folder = join(dir, "folder");
  mkdirSync(bin);
  mkdirSync(folder);
  writeFileSync(join(bin, "git"), "#!/bin/sh\nkill -9 $$\n");
  chmodSync(join(bin, "git"), 0o755);
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}` };
  const run = spawnSync(process.execPath, [CLI, "check", folder], { encoding: "utf8", timeout: 60_000, env });
  assert.equal(run.status, 2);
  assert.equal(run.stderr.trim(), "sarhad: git: killed by SIGKILL");
});
