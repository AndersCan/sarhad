import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { tmpdir } from "node:os";

const CLI = fileURLToPath(new URL("../cli.ts", import.meta.url));

interface JsonUnit { file: string; lines?: [number, number]; entities: string[] }
interface JsonReport { chunks: { units: JsonUnit[] }[] }

interface SarhadOptions { cwd: string }
interface GitOptions { args: string[] }

function sarhad(args: string[], options: SarhadOptions) {
  return spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", cwd: options.cwd, timeout: 60_000 });
}

function git(cwd: string, options: GitOptions): void {
  const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
  spawnSync("git", options.args, { cwd, encoding: "utf8", timeout: 60_000, env });
}

/** Runs `split conflict --json` in the repo and returns the units of every chunk. */
function conflictUnits(repo: string): JsonUnit[] {
  const run = sarhad(["split", "conflict", "--max-tokens", "2000", "--json"], { cwd: repo });
  assert.equal(run.status, 0, run.stderr);
  const report: JsonReport = JSON.parse(run.stdout);
  return report.chunks.flatMap((chunk) => chunk.units);
}

interface Files { [path: string]: string }

interface MergeRepoOptions { base: Files; side: Files; main: Files }

interface WriteFilesOptions { repo: string; files: Files }

function writeFiles(options: WriteFilesOptions): void {
  for (const [path, text] of Object.entries(options.files)) {
    mkdirSync(join(options.repo, path, ".."), { recursive: true });
    writeFileSync(join(options.repo, path), text);
  }
}

/** A repo with `base` committed on main, then `side` and `main` edits committed on each side and merged (conflicts expected). */
function mergeRepo(options: MergeRepoOptions): string {
  const repo = mkdtempSync(join(tmpdir(), "sarhad-conflict-"));
  git(repo, { args: ["init", "-q", "-b", "main"] });
  writeFiles({ repo, files: options.base });
  git(repo, { args: ["add", "-A"] });
  git(repo, { args: ["commit", "-qm", "base"] });
  git(repo, { args: ["checkout", "-qb", "side"] });
  writeFiles({ repo, files: options.side });
  git(repo, { args: ["add", "-A"] });
  git(repo, { args: ["commit", "-qm", "side"] });
  git(repo, { args: ["checkout", "-q", "main"] });
  writeFiles({ repo, files: options.main });
  git(repo, { args: ["add", "-A"] });
  git(repo, { args: ["commit", "-qm", "main"] });
  git(repo, { args: ["merge", "-q", "side"] });
  return repo;
}

test("sarhad#158: a conflicted path with a leading space gets its HEAD marker size like other paths", () => {
  const repo = mergeRepo({
    base: { ".gitattributes": "* conflict-marker-size=10\n", " a.txt": "a\n", "b.txt": "a\n" },
    side: { " a.txt": "side\n", "b.txt": "side\n" },
    main: { " a.txt": "mine\n", "b.txt": "mine\n" },
  });
  const units = conflictUnits(repo);
  const b = units.filter((unit) => unit.file === "b.txt");
  const spaced = units.filter((unit) => unit.file === " a.txt");
  assert.equal(b.length, 1);
  assert.notEqual(b[0].lines, undefined);
  assert.equal(spaced.length, 1);
  assert.notEqual(spaced[0].lines, undefined, "' a.txt' has 10-char markers, so its block must be listed");
  rmSync(repo, { recursive: true, force: true });
});

test("sarhad#107: a 10-char marker size from the merge reports the real block, not literal 7-char marker text", () => {
  // Base holds a literal 7-character conflict block on lines 1-5; line 7 is the real conflict.
  const literal = "<<<<<<< literal example\nx\n=======\ny\n>>>>>>> literal end\nhead\n";
  const repo = mergeRepo({
    base: { "a.txt": `${literal}line1\n` },
    side: { "a.txt": `${literal}OTHER\n` },
    main: { ".gitattributes": "a.txt conflict-marker-size=10\n", "a.txt": `${literal}MAIN\n` },
  });
  const units = conflictUnits(repo).filter((unit) => unit.file === "a.txt");
  // Real markers are 10 characters, starting on line 7.
  assert.ok(units.some((unit) => unit.lines !== undefined && unit.lines[0] <= 7 && unit.lines[1] >= 11), JSON.stringify(units));
  assert.ok(!units.some((unit) => unit.lines !== undefined && unit.lines[1] <= 6), JSON.stringify(units));
  rmSync(repo, { recursive: true, force: true });
});
