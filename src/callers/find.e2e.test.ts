import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { MENTION_MARK, NO_MARK } from "./units.ts";
import assert from "node:assert/strict";
import { callerUnits } from "./find.ts";
import { config } from "../config.ts";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { startServer } from "../lsp/server.ts";
import { test } from "node:test";
import { tmpdir } from "node:os";
import { unitOf } from "../split/pack.ts";

const MATH = "export function add(a: number, b: number): number {\n  return a + b;\n}\n";
const APP = 'import { add } from "./math.ts";\nexport function total(): number {\n  return add(1, 2);\n}\n';

function connect(top: string): ReturnType<typeof startServer> {
  return startServer(top, { tscPath: config.tscPath });
}

interface InRepoOptions {
  body: (repo: string, link: string) => Promise<void>;
}

/** A committed repository holding `files`, and a link to it; removed after `body`. */
async function inRepo(files: Record<string, string>, options: InRepoOptions): Promise<void> {
  const parent = mkdtempSync(join(tmpdir(), "sarhad-find-"));
  const repo = join(parent, "repo");
  mkdirSync(join(repo, "src"), { recursive: true });
  for (const [path, text] of Object.entries(files)) writeFileSync(join(repo, path), text);
  const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
  for (const args of [["init", "-q", "-b", "main"], ["add", "-A"], ["commit", "-qm", "base"]]) spawnSync("git", args, { cwd: repo, env });
  const link = join(parent, "link");
  symlinkSync(repo, link);
  try {
    await options.body(repo, link);
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
}

test("callerUnits with the real git, file system and server finds a caller, reached through a linked repository", async () => {
  await inRepo({ "src/math.ts": MATH, "src/app.ts": APP }, { body: async (_repo, link) => {
    const result = await callerUnits(link, { symbol: { file: "src/math.ts", name: "add" }, patterns: [], connect });
    const rows = [
      { text: `${NO_MARK}export function total(): number {`, line: 2 },
      { text: `${MENTION_MARK}  return add(1, 2);`, line: 3 },
      { text: `${NO_MARK}}`, line: 4 },
    ];
    assert.deepEqual(result, { ok: true, units: [unitOf({ file: "src/app.ts", rows, entities: ["total"] })] });
  } });
});

test("callerUnits with the real file system refuses a symbol file that is a symbolic link", async () => {
  await inRepo({ "src/math.ts": MATH, "src/app.ts": APP }, { body: async (repo) => {
    symlinkSync("math.ts", join(repo, "src/alias.ts"));
    const result = await callerUnits(repo, { symbol: { file: "src/alias.ts", name: "add" }, patterns: [], connect });
    assert.deepEqual(result, { ok: false, message: "--symbol src/alias.ts: no such file in the repository" });
  } });
});

test("callerUnits keeps a caller on the definition's line that lies outside the definition", async () => {
  const text = "export const foo = 1; export const bar = foo * 2;\nexport function baz() {\n  return foo;\n}\n";
  await inRepo({ "src/a.ts": text }, { body: async (repo) => {
    const result = await callerUnits(repo, { symbol: { file: "src/a.ts", name: "foo" }, patterns: [], connect });
    const marked: number[] = [];
    for (const unit of result.ok ? result.units : []) for (const row of unit.rows) if (row.text.startsWith(MENTION_MARK)) marked.push(row.line ?? 0);
    assert.deepEqual({ ok: result.ok, marked }, { ok: true, marked: [1, 3] });
  } });
});

// Lone \r breaks before the declaration: the server counts them as lines, sarhad does not.
const CR_MATH = "// a\r// b\r// c\n\nexport function add(a: number, b: number): number { return a + b; }\n";

test("callerUnits with a --path filter that leaves out the symbol's file still resolves a declaration after lone \\r breaks", async () => {
  const repo = mkdtempSync(join(tmpdir(), "sarhad-review-"));
  try {
    mkdirSync(join(repo, "src"));
    writeFileSync(join(repo, "src/math.ts"), CR_MATH);
    writeFileSync(join(repo, "src/app.ts"), APP);
    const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
    for (const args of [["init", "-q", "-b", "main"], ["add", "-A"], ["commit", "-qm", "base"]]) spawnSync("git", args, { cwd: repo, env });
    const symbol = { file: "src/math.ts", name: "add" };
    const all = await callerUnits(repo, { symbol, patterns: [], connect });
    assert.equal(all.ok, true, "without --path the server's answer resolves the declaration");
    const filtered = await callerUnits(repo, { symbol, patterns: [/^src\/app\.ts$/], connect });
    assert.deepEqual(filtered.ok ? filtered.units.map((one) => one.file) : filtered.message, ["src/app.ts"]);
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});
