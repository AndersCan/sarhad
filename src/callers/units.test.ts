import { callerUnits, fileCallerUnits, MENTION_MARK, NO_MARK } from "./units.ts";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { type Row, unitOf } from "../split/pack.ts";
import assert from "node:assert/strict";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { tmpdir } from "node:os";

const FILE = "src/app.ts";

function mention(line: number) {
  return (text: string): Row => ({ text: MENTION_MARK + text, line });
}

function plain(line: number) {
  return (text: string): Row => ({ text: NO_MARK + text, line });
}

test("fileCallerUnits: a last line with no final newline is still shown", async () => {
  const text = "function a() {\n  git();\n}";
  assert.deepEqual(await fileCallerUnits(FILE, { text, name: "git", skip: [] }), [
    unitOf({ file: FILE, entities: ["a"], rows: [plain(1)("function a() {"), mention(2)("  git();"), plain(3)("}")] }),
  ]);
});

test("fileCallerUnits: a span that covers every mention gives no units", async () => {
  const text = "function a() {\n  git();\n}\n";
  assert.deepEqual(await fileCallerUnits(FILE, { text, name: "git", skip: [{ start: 1, end: 3 }] }), []);
});

test("fileCallerUnits: a name that is only a longer identifier gives no units", async () => {
  const text = "function a() {\n  gitx();\n}\n";
  assert.deepEqual(await fileCallerUnits(FILE, { text, name: "git", skip: [] }), []);
});

test("fileCallerUnits: two tests whose suite title holds :: merge into one unit naming both", async () => {
  const text = [
    `describe("Repo::log", () => {`,
    `  test("one", () => { git(["a"]); });`,
    `  test("two", () => { git(["b"]); });`,
    `});`,
    "",
  ].join("\n");
  assert.deepEqual(await fileCallerUnits("src/repo.test.ts", { text, name: "git", skip: [] }), [
    unitOf({
      file: "src/repo.test.ts",
      entities: ["describe Repo::log > test one", "describe Repo::log > test two"],
      rows: [mention(2)('  test("one", () => { git(["a"]); });'), mention(3)('  test("two", () => { git(["b"]); });')],
    }),
  ]);
});

test("fileCallerUnits: a regex literal naming the symbol is a call site", async () => {
  const text = "const s = /applyDiscount\\b/;\n";
  const units = await fileCallerUnits(FILE, { text, name: "applyDiscount", skip: [] });
  assert.equal(units.length, 1);
  assert.ok(units[0].rows.some((row) => row.text.startsWith(MENTION_MARK)));
});

interface RunGitInOptions {
  args: string[];
}

function runGitIn(repo: string, options: RunGitInOptions): void {
  const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
  spawnSync("git", options.args, { cwd: repo, encoding: "utf8", env });
}

test("callerUnits: a file outside the patterns is not searched, though it names the symbol", async () => {
  const repo = mkdtempSync(join(tmpdir(), "sarhad-units-pattern-"));
  try {
    runGitIn(repo, { args: ["init", "-q", "-b", "main"] });
    mkdirSync(join(repo, "src"));
    writeFileSync(join(repo, "src/git.ts"), "export function git(): string {\n  return \"\";\n}\n");
    writeFileSync(join(repo, "src/app.ts"), 'import { git } from "./git";\n');
    runGitIn(repo, { args: ["add", "-A"] });
    runGitIn(repo, { args: ["commit", "-qm", "base"] });
    assert.deepEqual(await callerUnits(repo, { symbol: { file: "src/git.ts", name: "git" }, patterns: [/^lib\//] }), { ok: true, units: [] });
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test("fileCallerUnits: a call on the definition's line outside the definition is still shown", async () => {
  const text =
    "export function applyDiscount(x: number): number { return x + 1; } export const run = (): number => applyDiscount(1);\n";
  assert.deepEqual(await fileCallerUnits("cart.ts", { text, name: "applyDiscount", skip: [{ start: 1, end: 1 }] }), [
    unitOf({ file: "cart.ts", entities: ["applyDiscount", "run"], rows: [mention(1)(text.slice(0, -1))] }),
  ]);
});

test("fileCallerUnits: a call that starts right after a skipped definition is still shown", async () => {
  const text = "function git() {}git();\n";
  assert.deepEqual(await fileCallerUnits("cart.ts", { text, name: "git", skip: [{ start: 1, end: 1 }] }), [
    unitOf({ file: "cart.ts", entities: ["git"], rows: [mention(1)(text.slice(0, -1))] }),
  ]);
});

test("fileCallerUnits: a method named like a skipped definition is not part of that definition", async () => {
  const text = "function git() {} class K { git() { return 1; } }\n";
  assert.deepEqual(await fileCallerUnits("cart.ts", { text, name: "git", skip: [{ start: 1, end: 1 }] }), [
    unitOf({ file: "cart.ts", entities: ["git", "K"], rows: [mention(1)(text.slice(0, -1))] }),
  ]);
});

test("fileCallerUnits: a skipped definition's text found earlier in the file does not hide a later one", async () => {
  const text = "function git() { return 1; }\nfunction git() { return 1; }\n";
  assert.deepEqual(await fileCallerUnits("cart.ts", { text, name: "git", skip: [{ start: 2, end: 2 }] }), [
    unitOf({ file: "cart.ts", entities: ["git"], rows: [mention(1)("function git() { return 1; }")] }),
  ]);
});
