// Re-running start on the same base after fixing a broken scope file: the unparseable record is replaced, so check runs.
import { after, test } from "node:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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

test("sarhad: start on a clean tree with an unreadable scope entry warns, records the base and exits 0", () => {
  const dir = mkdtempSync(join(tmpdir(), "sarhad-scope-unreadable-"));
  dirs.push(dir);
  mkdirSync(join(dir, ".scopes", "broken.yaml"), { recursive: true });
  writeFileSync(join(dir, ".scopes", "ok.yaml"), "a.ts: any\n");
  writeFileSync(join(dir, "a.ts"), "export const a = 1;\n");
  git(dir, { args: ["init", "-q"] });
  git(dir, { args: ["config", "user.email", "t@x"] });
  git(dir, { args: ["config", "user.name", "t"] });
  git(dir, { args: ["add", "-A"] });
  git(dir, { args: ["commit", "-qm", "base"] });

  const started = cli(["start", dir]);
  assert.equal(started.status, 0, started.stderr || started.stdout);
  assert.match(started.stderr, /WARN scopes not checked/);
  assert.equal(existsSync(join(dir, ".git", "sarhad", "base")), true);

  const checked = cli(["check", dir]);
  assert.notEqual(checked.status, 2, checked.stderr || checked.stdout);

  rmSync(join(dir, ".scopes", "broken.yaml"), { recursive: true });
  writeFileSync(join(dir, ".scopes", "broken.yaml"), "b.ts: any\n");
  writeFileSync(join(dir, "b.ts"), "export const b = 1;\n");
  git(dir, { args: ["add", "-A"] });
  git(dir, { args: ["commit", "-qm", "scopes"] });
  const restarted = cli(["start", dir]);
  assert.equal(restarted.status, 0, restarted.stderr || restarted.stdout);
  const base = readFileSync(join(dir, ".git", "sarhad", "base"), "utf8").trim();
  const cacheRoot = join(dir, ".git", "sarhad", "cache");
  const cacheDir = readdirSync(cacheRoot).find((name) => name.startsWith(`${base}-`));
  assert.ok(cacheDir, "no cache directory for the new base");
  const record = JSON.parse(readFileSync(join(cacheRoot, cacheDir, "scopes.json"), "utf8"));
  assert.equal(record.files["broken.yaml"], "b.ts: any\n");
  const rechecked = cli(["check", dir]);
  assert.equal(rechecked.status, 0, rechecked.stderr || rechecked.stdout);
});

test("review-1: start replaces a scope record that is not JSON", () => {
  const dir = mkdtempSync(join(tmpdir(), "sarhad-review-1-"));
  dirs.push(dir);
  mkdirSync(join(dir, ".scopes"));
  writeFileSync(join(dir, ".scopes", "agentA.yaml"), "a.ts: any\n");
  writeFileSync(join(dir, "a.ts"), "export const a = 1;\n");
  git(dir, { args: ["init", "-q"] });
  git(dir, { args: ["config", "user.email", "t@x"] });
  git(dir, { args: ["config", "user.name", "t"] });
  git(dir, { args: ["add", "-A"] });
  git(dir, { args: ["commit", "-qm", "base"] });

  assert.equal(cli(["start", dir]).status, 0);
  const cacheDir = join(dir, ".git", "sarhad", "cache");
  const [base] = readdirSync(cacheDir);
  const record = join(cacheDir, base, "scopes.json");
  writeFileSync(record, "not json{");

  const restarted = cli(["start", dir]);
  assert.equal(restarted.status, 0, restarted.stderr);
});
