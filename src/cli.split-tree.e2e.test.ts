// `split implement --fanout` through the CLI: the tree's files, scopes that check and start, and a line per orchestrator in check.
import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { basename, join } from "node:path";
import { spawnSync } from "node:child_process";
import { after, test } from "node:test";
import { tmpdir } from "node:os";

const CLI = fileURLToPath(new URL("./cli.ts", import.meta.url));
const STUB = 'throw new Error("skeleton-notimplemented");';
const dirs: string[] = [];
after(() => { for (const dir of dirs) rmSync(dir, { recursive: true, force: true }); });

interface SarhadOptions { cwd: string }
interface GitOptions { cwd: string; args: string[] }
interface JsonChunk { id: number; agent?: string }
interface JsonLead { agent: string; children: string[]; chunkIds: number[] }
interface SplitReport { chunks: JsonChunk[]; orchestrators?: JsonLead[] }
interface TreeRun extends SplitReport { out: string }

function sarhad(args: string[], options: SarhadOptions) {
  return spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", cwd: options.cwd, timeout: 60_000 });
}

function git(options: GitOptions): void {
  const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
  assert.equal(spawnSync("git", options.args, { cwd: options.cwd, encoding: "utf8", env }).status, 0);
}

function write(dir: string, files: Record<string, string>): void {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(dir, path, ".."), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
}

/** One file: a stub `fN`, and a finished constant `kN` that no scope names. */
function stubFile(fileNo: number): string {
  return `export function f${fileNo}(): number {\n  ${STUB}\n}\nexport const k${fileNo} = 1;\n`;
}

/** `count` one-stub files, plus src/extra.ts which no split touches. Committed; not started. */
function freshRepo(count = 5): string {
  const dir = mkdtempSync(join(tmpdir(), "sarhad-tree-"));
  dirs.push(dir);
  git({ cwd: dir, args: ["init", "-q", "-b", "main"] });
  const files: Record<string, string> = { "src/extra.ts": "export const z = 1;\n" };
  for (let fileNo = 1; fileNo <= count; fileNo++) files[`src/f${fileNo}.ts`] = stubFile(fileNo);
  write(dir, files);
  git({ cwd: dir, args: ["add", "-A"] });
  git({ cwd: dir, args: ["commit", "-qm", "skeleton"] });
  return dir;
}

function listing(out: string): string[] {
  return readdirSync(out).sort();
}

/** The file names on the `wrote` lines of a run's output, sorted. */
function wroteNames(stdout: string): string[] {
  const names: string[] = [];
  for (const line of stdout.split("\n")) if (line.startsWith("wrote ")) names.push(basename(line.slice("wrote ".length)));
  return names.sort();
}

/** Splits the stubs into a fresh out folder with the given budget and extra options, copies the .yaml files into `.scopes`. */
interface SplitOptions { maxTokens: string; extra: string[] }

function splitTree(dir: string, options: SplitOptions): TreeRun {
  const out = mkdtempSync(join(tmpdir(), "sarhad-tree-out-"));
  dirs.push(out);
  const args = ["split", "implement", ".", "--match", "skeleton-notimplemented", "--max-tokens", options.maxTokens, "--out", out, "--json", ...options.extra];
  const run = sarhad(args, { cwd: dir });
  assert.equal(run.status, 0, run.stderr);
  mkdirSync(join(dir, ".scopes"), { recursive: true });
  for (const name of listing(out).filter((file) => file.endsWith(".yaml"))) cpSync(join(out, name), join(dir, ".scopes", name));
  return { ...JSON.parse(run.stdout), out };
}

/** At five chunks and fanout 2: chunk-01 leads chunk-01.01 (chunks 1, 2) and chunk-01.02 (chunk 3); chunk-02 leads chunks 4 and 5. */
const TREE_FILES = [
  "chunk-01.md", "chunk-01.yaml", "chunk-01.01.md", "chunk-01.01.yaml", "chunk-02.md", "chunk-02.yaml",
  "chunk-01.01.01.md", "chunk-01.01.01.yaml", "chunk-01.01.02.md", "chunk-01.01.02.yaml", "chunk-01.02.md", "chunk-01.02.yaml",
  "chunk-02.01.md", "chunk-02.01.yaml", "chunk-02.02.md", "chunk-02.02.yaml",
].sort();

/** 240 tokens per chunk: each stub file (~175 tokens) is a chunk of its own. */
function treeRepo(): { dir: string; run: TreeRun } {
  const dir = freshRepo();
  return { dir, run: splitTree(dir, { maxTokens: "240", extra: ["--fanout", "2"] }) };
}

test("split implement --fanout 2 writes every .md and .yaml of the tree and lists each .md as wrote; the .yaml files make scopes clean and start exit 0", () => {
  const { dir, run } = treeRepo();
  assert.equal(run.chunks.length, 5, "five chunks, one per file");
  assert.deepEqual(listing(run.out), TREE_FILES);
  const plainOut = mkdtempSync(join(tmpdir(), "sarhad-tree-out-"));
  dirs.push(plainOut);
  const plain = sarhad(["split", "implement", ".", "--match", "skeleton-notimplemented", "--max-tokens", "240", "--fanout", "2", "--out", plainOut], { cwd: freshRepo() });
  assert.equal(plain.status, 0, plain.stderr);
  // The list names the .md files, as every split does; each has its .yaml beside it.
  assert.deepEqual(wroteNames(plain.stdout), TREE_FILES.filter((file) => file.endsWith(".md")));
  const scopes = sarhad(["scopes", "."], { cwd: dir });
  assert.equal(scopes.status, 0, scopes.stdout + scopes.stderr);
  assert.match(scopes.stdout, /^result: clean$/m);
  const start = sarhad(["start", "."], { cwd: dir });
  assert.equal(start.status, 0, start.stdout + start.stderr);
});

test("split implement --fanout 2 --json: each chunk's agent and the orchestrators with their chunks", () => {
  const { run } = treeRepo();
  assert.deepEqual(run.chunks.map((chunk) => chunk.agent), ["chunk-01.01.01", "chunk-01.01.02", "chunk-01.02", "chunk-02.01", "chunk-02.02"]);
  assert.deepEqual(run.orchestrators?.map((lead) => lead.agent), ["chunk-01", "chunk-01.01", "chunk-02"]);
  assert.deepEqual(run.orchestrators?.map((lead) => lead.chunkIds), [[1, 2, 3], [1, 2], [4, 5]]);
});

test("without --fanout, --json has the chunks and no orchestrators key", () => {
  const dir = freshRepo();
  const out = mkdtempSync(join(tmpdir(), "sarhad-tree-out-"));
  dirs.push(out);
  const run = sarhad(["split", "implement", ".", "--match", "skeleton-notimplemented", "--max-tokens", "240", "--json", "--out", out], { cwd: dir });
  assert.equal(run.status, 0, run.stderr);
  const report: SplitReport = JSON.parse(run.stdout);
  assert.equal(report.chunks.length, 5);
  assert.equal("orchestrators" in report, false);
});

test("a leaf edit checks clean, with a line per orchestrator and its counts", () => {
  const { dir } = treeRepo();
  assert.equal(sarhad(["start", "."], { cwd: dir }).status, 0);
  write(dir, { "src/f1.ts": stubFile(1).replace(STUB, "return 1;") });
  const checked = sarhad(["check", "."], { cwd: dir });
  assert.equal(checked.status, 0, checked.stdout + checked.stderr);
  const lines = checked.stdout.split("\n");
  assert.ok(lines.includes("chunk-01: 1 change, 0 CREEP, 0 new errors"), checked.stdout);
  assert.ok(lines.includes("  chunk-01.01: 1 change, 0 CREEP, 0 new errors"), checked.stdout);
  assert.ok(lines.includes("chunk-02: 0 changes, 0 CREEP, 0 new errors"), checked.stdout);
});

test("an edit to an existing entity no scope names, in a file an orchestrator holds, is CREEP on that orchestrator's line, exit 1", () => {
  const { dir } = treeRepo();
  assert.equal(sarhad(["start", "."], { cwd: dir }).status, 0);
  write(dir, { "src/f1.ts": stubFile(1).replace("k1 = 1", "k1 = 2") });
  const checked = sarhad(["check", "."], { cwd: dir });
  assert.equal(checked.status, 1, checked.stdout + checked.stderr);
  const lines = checked.stdout.split("\n");
  assert.ok(lines.includes("chunk-01: 0 changes, 1 CREEP, 0 new errors"), checked.stdout);
  assert.ok(lines.includes("  chunk-01.01: 0 changes, 1 CREEP, 0 new errors"), checked.stdout);
  assert.ok(lines.includes("chunk-02: 0 changes, 0 CREEP, 0 new errors"), checked.stdout);
});

test("an edit in a file no part holds gives the outside line and exit 1", () => {
  const { dir } = treeRepo();
  assert.equal(sarhad(["start", "."], { cwd: dir }).status, 0);
  write(dir, { "src/extra.ts": "export const z = 2;\n" });
  const checked = sarhad(["check", "."], { cwd: dir });
  assert.equal(checked.status, 1, checked.stdout + checked.stderr);
  assert.ok(checked.stdout.split("\n").includes("outside every part: 1 CREEP, 0 new errors"), checked.stdout);
});

test("a rerun with a larger --max-tokens leaves no stale file of the first tree in --out", () => {
  const { dir, run: first } = treeRepo();
  const rerun = sarhad(["split", "implement", ".", "--match", "skeleton-notimplemented", "--max-tokens", "1000000", "--fanout", "2", "--out", first.out], { cwd: dir });
  assert.equal(rerun.status, 0, rerun.stderr);
  // All five stubs fit one chunk, so the new tree is the flat chunk-01 alone.
  assert.deepEqual(listing(first.out), ["chunk-01.md", "chunk-01.yaml"]);
  assert.deepEqual(wroteNames(rerun.stdout), ["chunk-01.md"]);
});

test("without --fanout the files are chunk-NN.md and .yaml as before, and check prints no orchestrator line", () => {
  const dir = freshRepo();
  const out = mkdtempSync(join(tmpdir(), "sarhad-tree-out-"));
  dirs.push(out);
  const run = sarhad(["split", "implement", ".", "--match", "skeleton-notimplemented", "--max-tokens", "240", "--out", out], { cwd: dir });
  assert.equal(run.status, 0, run.stderr);
  const expected: string[] = [];
  for (const chunkNo of [1, 2, 3, 4, 5]) expected.push(`chunk-0${chunkNo}.md`, `chunk-0${chunkNo}.yaml`);
  expected.sort();
  assert.deepEqual(listing(out), expected);
  mkdirSync(join(dir, ".scopes"));
  for (const name of listing(out).filter((file) => file.endsWith(".yaml"))) cpSync(join(out, name), join(dir, ".scopes", name));
  assert.equal(sarhad(["start", "."], { cwd: dir }).status, 0);
  write(dir, { "src/extra.ts": "export const z = 2;\n" });
  const checked = sarhad(["check", "."], { cwd: dir });
  assert.equal(checked.status, 1);
  assert.doesNotMatch(checked.stdout, /outside every part|^\S+: \d+ changes?, \d+ CREEP/m);
});

test("nine chunks with --fanout 2 make a three-level tree that passes scopes", () => {
  const dir = freshRepo(9);
  const run = splitTree(dir, { maxTokens: "240", extra: ["--fanout", "2"] });
  assert.equal(run.chunks.length, 9, "nine chunks, one per file");
  assert.ok(run.orchestrators?.some((lead) => lead.agent.split(".").length === 3), "an orchestrator three names deep");
  const scopes = sarhad(["scopes", "."], { cwd: dir });
  assert.equal(scopes.status, 0, scopes.stdout + scopes.stderr);
  assert.match(scopes.stdout, /^result: clean$/m);
});
