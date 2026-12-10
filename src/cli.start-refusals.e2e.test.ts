import { after, test } from "node:test";
import { dirname, join } from "node:path";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";

const CLI = fileURLToPath(new URL("./cli.ts", import.meta.url));

const dirs: string[] = [];
after(() => { for (const dir of dirs) rmSync(dir, { recursive: true, force: true }); });

function cli(args: string[]) {
  return spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", timeout: 60_000 });
}

interface GitOptions { dir: string; args: string[] }
function git(options: GitOptions): string {
  const result = spawnSync("git", ["-C", options.dir, ...options.args], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

function write(dir: string, files: Record<string, string>): void {
  for (const file of Object.keys(files)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), files[file]);
  }
}

test("start after a commit with a clean tree re-baselines even when the recorded base was pruned", () => {
  const dir = mkdtempSync(join(tmpdir(), "sarhad-start-"));
  dirs.push(dir);
  write(dir, { "src/a.ts": "export const a = 1;\n", "src/b.ts": "export const b = 1;\n", ".scopes/g.yaml": "src/a.ts: any\nsrc/b.ts: any\n" });
  for (const args of [["init", "-q"], ["config", "user.email", "t@x"], ["config", "user.name", "t"], ["add", "-A"], ["commit", "-qm", "base"]]) git({ dir, args });
  write(dir, { "src/b.ts": "export const b = 2;\n" });
  assert.equal(cli(["start", dir]).status, 0);
  const gitDir = git({ dir, args: ["rev-parse", "--absolute-git-dir"] });
  const baseFile = join(gitDir, "sarhad", "base");
  const recorded = readFileSync(baseFile, "utf8").trim();
  git({ dir, args: ["add", "-A"] });
  git({ dir, args: ["commit", "-qm", "commit b edit"] });
  git({ dir, args: ["gc", "--prune=now", "-q"] });
  assert.notEqual(spawnSync("git", ["-C", dir, "cat-file", "-e", recorded], { encoding: "utf8" }).status, 0);
  const restarted = cli(["start", dir]);
  assert.equal(restarted.status, 0, restarted.stderr);
  const head = git({ dir, args: ["rev-parse", "HEAD"] });
  assert.equal(readFileSync(baseFile, "utf8").trim(), head);
});

interface DiscardOptions { stderr: string }
function runDiscardThenStart(dir: string, options: DiscardOptions): void {
  const discard = /^discard with: (.+)$/m.exec(options.stderr);
  assert.ok(discard, options.stderr);
  const discarded = spawnSync("sh", ["-c", discard[1]], { encoding: "utf8" });
  assert.equal(discarded.status, 0, discarded.stderr);
  const restarted = cli(["start", dir]);
  assert.equal(restarted.status, 0, restarted.stderr);
}

test("start refusal names the untracked file and a discard command that clears it, so following it lets start exit 0", () => {
  const dir = mkdtempSync(join(tmpdir(), "sarhad-start-"));
  dirs.push(dir);
  write(dir, { "src/a.ts": "export const a = 1;\n", "notes.txt": "kept\n", ".scopes/g.yaml": "src/a.ts: any\nsrc/new.ts: any\n" });
  for (const args of [["init", "-q"], ["config", "user.email", "t@x"], ["config", "user.name", "t"], ["add", "-A"], ["commit", "-qm", "base"]]) git({ dir, args });
  assert.equal(cli(["start", dir]).status, 0);
  write(dir, { "src/a.ts": "export const a = 2;\n", "src/new.ts": "export const n = 1;\n" });
  const refused = cli(["start", dir]);
  assert.equal(refused.status, 2);
  assert.match(refused.stderr, /^changed: .*src\/new\.ts/m);
  assert.match(refused.stderr, /^discard with: git -C \S+ checkout -- src\/a\.ts && git -C \S+ clean -f -- src\/new\.ts$/m);
  runDiscardThenStart(dir, { stderr: refused.stderr });
  assert.equal(readFileSync(join(dir, "notes.txt"), "utf8"), "kept\n");
});

test("start refusal with only tracked edits shows only the checkout step, and following it lets start exit 0", () => {
  const dir = mkdtempSync(join(tmpdir(), "sarhad-start-"));
  dirs.push(dir);
  write(dir, { "src/a.ts": "export const a = 1;\n", ".scopes/g.yaml": "src/a.ts: any\n" });
  for (const args of [["init", "-q"], ["config", "user.email", "t@x"], ["config", "user.name", "t"], ["add", "-A"], ["commit", "-qm", "base"]]) git({ dir, args });
  assert.equal(cli(["start", dir]).status, 0);
  write(dir, { "src/a.ts": "export const a = 2;\n" });
  const refused = cli(["start", dir]);
  assert.equal(refused.status, 2);
  assert.match(refused.stderr, /^discard with: git -C \S+ checkout -- src\/a\.ts$/m);
  assert.doesNotMatch(refused.stderr, /clean/);
  runDiscardThenStart(dir, { stderr: refused.stderr });
});

test("rebase refusal for a snapshot base names steps that clear it, so following them lets rebase proceed", () => {
  const dir = mkdtempSync(join(tmpdir(), "sarhad-start-"));
  dirs.push(dir);
  write(dir, { "src/a.ts": "export const a = 1;\n", ".scopes/g.yaml": "src/a.ts: any\n" });
  for (const args of [["init", "-q"], ["config", "user.email", "t@x"], ["config", "user.name", "t"], ["add", "-A"], ["commit", "-qm", "base"]]) git({ dir, args });
  const onto = git({ dir, args: ["rev-parse", "HEAD"] });
  write(dir, { "src/a.ts": "export const a = 2;\n" });
  assert.equal(cli(["start", dir]).status, 0);
  const refused = cli(["rebase", onto, dir]);
  assert.equal(refused.status, 2);
  assert.match(refused.stderr, /holds edits that were not committed when start ran, and a rebase cannot carry them; /);
  const advice = /; (.+)$/m.exec(refused.stderr.trim());
  assert.ok(advice, refused.stderr);
  assert.match(advice[1], /commit the edits/);
  const start = /'(sarhad start [^']+)'/.exec(advice[1]);
  assert.ok(start, refused.stderr);
  git({ dir, args: ["add", "-A"] });
  git({ dir, args: ["commit", "-qm", "agent edits"] });
  const startArgs = start[1].split(" ").slice(1);
  const restarted = cli(startArgs);
  assert.equal(restarted.status, 0, restarted.stderr);
  const rebased = cli(["rebase", onto, dir]);
  assert.doesNotMatch(rebased.stderr, /holds edits/);
});
