import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { EMPTY_POLICY } from "./tiers.ts";
import { join } from "node:path";
import { reviewUnits } from "./sources.ts";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { tmpdir } from "node:os";

interface GitOptions {
  cwd: string;
  args: string[];
}

function git(options: GitOptions): string {
  const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
  return spawnSync("git", options.args, { cwd: options.cwd, encoding: "utf8", timeout: 60_000, env }).stdout.trim();
}

function repoWith(files: Record<string, string>): string {
  const repo = mkdtempSync(join(tmpdir(), "sarhad-sources-"));
  git({ cwd: repo, args: ["init", "-q", "-b", "main"] });
  write(repo, files);
  git({ cwd: repo, args: ["add", "-A"] });
  git({ cwd: repo, args: ["commit", "-qm", "base"] });
  return repo;
}

function write(repo: string, files: Record<string, string>): void {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(repo, path, ".."), { recursive: true });
    writeFileSync(join(repo, path), text);
  }
}

test("review: a subdirectory as repo still covers the whole repository", async () => {
  const repo = repoWith({ "sub/a.ts": "export const a = 1;\n", "b.ts": "export const b = 1;\n" });
  write(repo, { "b.ts": "export const b = 2;\n" });
  git({ cwd: repo, args: ["commit", "-qam", "change b"] });
  write(repo, { "sub/a.ts": "export const a = 2;\n", "c.ts": "export const c = 1;\n" });
  const units = await reviewUnits(join(repo, "sub"), { patterns: [], policy: EMPTY_POLICY, base: "HEAD~1" });
  assert.deepEqual([...new Set(units.map((unit) => unit.file))].sort(), ["b.ts", "c.ts", "sub/a.ts"]);
});

test("review: a hunk inside a function between top-level lines is not named <top-level>", async () => {
  const repo = repoWith({ "a.ts": 'import { x } from "./x";\n\n\n\n\n\n\n\nfunction f() {\n  return 1;\n}\n\n\n\n\n\n\n\nconsole.log(x);\n' });
  write(repo, { "a.ts": '// @ts-nocheck\nimport { x } from "./x";\n\n\n\n\n\n\n\nfunction f() {\n  // just a comment\n  return 1;\n}\n\n\n\n\n\n\n\nconsole.log(x);\n' });
  const units = await reviewUnits(repo, { patterns: [], policy: EMPTY_POLICY, base: "HEAD" });
  assert.deepEqual(units.map((unit) => ({ entities: unit.entities, tier: unit.tier, why: unit.why })), [
    { entities: ["<top-level>"], tier: "high", why: "<top-level>: new suppression" },
    { entities: ["f"], tier: "low", why: "formatting or comments only" },
  ]);
});

test("review: a hunk is not named by a deleted entity it does not touch", async () => {
  const middle = "const keep = [\n" + "  0,\n".repeat(10) + "];\n";
  const repo = repoWith({ "a.ts": "function f() {\n  return 1;\n}\n" + middle + "function gone() {\n  return 2;\n}\n" });
  write(repo, { "a.ts": "function f() {\n  return 3;\n}\n" + middle });
  const units = await reviewUnits(repo, { patterns: [], policy: EMPTY_POLICY, base: "HEAD" });
  assert.deepEqual(units.map((unit) => unit.entities), [["f"], ["gone"]]);
});

test("review: a declaration exported by an export list or a shared export const is exported", async () => {
  const repo = repoWith({
    "a.ts": "function listed(a: number): number {\n  return a;\n}\nexport { listed };\n",
    "b.ts": "export const p: number = 1, q: number = 2;\n",
    "c.ts": "function unlisted(a: number): number {\n  return a;\n}\nexport { other as listed };\n",
    "d.ts": "function reexported(a: number): number {\n  return a;\n}\nexport { reexported } from \"./other\";\n",
  });
  write(repo, {
    "a.ts": 'function listed(a: string): number {\n  return 0;\n}\nexport { listed };\n',
    "b.ts": 'export const p: string = "1", q: number = 2;\n',
    "c.ts": "function unlisted(a: string): number {\n  return 0;\n}\nexport { other as listed };\n",
    "d.ts": 'function reexported(a: string): number {\n  return 0;\n}\nexport { reexported } from "./other";\n',
  });
  const units = await reviewUnits(repo, { patterns: [], policy: EMPTY_POLICY, base: "HEAD" });
  assert.deepEqual(units.map((unit) => ({ file: unit.file, tier: unit.tier, why: unit.why })), [
    { file: "a.ts", tier: "high", why: "listed: exported, declaration changed" },
    { file: "b.ts", tier: "high", why: "p: exported, declaration changed" },
    { file: "c.ts", tier: "mid", why: "code changed" },
    { file: "d.ts", tier: "mid", why: "code changed" },
  ]);
});

test("review: a declaration exported by export default name is exported", async () => {
  const repo = repoWith({
    "a.ts": "function f(a: number): number {\n  return a;\n}\nexport default f;\n",
    "b.ts": "function g(a: number): number {\n  return a;\n}\nexport default other;\n",
  });
  write(repo, {
    "a.ts": 'function f(a: string): number {\n  return 0;\n}\nexport default f;\n',
    "b.ts": 'function g(a: string): number {\n  return 0;\n}\nexport default other;\n',
  });
  const units = await reviewUnits(repo, { patterns: [], policy: EMPTY_POLICY, base: "HEAD" });
  assert.deepEqual(units.map((unit) => ({ file: unit.file, tier: unit.tier, why: unit.why })), [
    { file: "a.ts", tier: "high", why: "f: exported, declaration changed" },
    { file: "b.ts", tier: "mid", why: "code changed" },
  ]);
});

test("review: an exported class member, a plain export, and undeclared-export declarators are tiered by export", async () => {
  const repo = repoWith({
    "e.ts": "export function e(a: number): number {\n  return a;\n}\n",
    "k.ts": "export class K {\n  m(a: number): number {\n    return a;\n  }\n}\n",
    "r.ts": "const r: number = 1, s: number = 2;\n",
  });
  write(repo, {
    "e.ts": "export function e(a: string): number {\n  return 0;\n}\n",
    "k.ts": "export class K {\n  m(a: string): number {\n    return 0;\n  }\n}\n",
    "r.ts": 'const r: string = "1", s: number = 2;\n',
  });
  const units = await reviewUnits(repo, { patterns: [], policy: EMPTY_POLICY, base: "HEAD" });
  assert.deepEqual(units.map((unit) => ({ file: unit.file, tier: unit.tier, why: unit.why })), [
    { file: "e.ts", tier: "high", why: "e: exported, declaration changed" },
    { file: "k.ts", tier: "high", why: "K::m: exported, declaration changed" },
    { file: "r.ts", tier: "mid", why: "code changed" },
  ]);
});

interface BodyOptions {
  z: number;
}

function body(suppressed: boolean, options: BodyOptions): string {
  const lines = ["function f() {", "  // comment"];
  if (suppressed) lines.push("  // @ts-ignore");
  for (let k = 1; k <= 12; k++) lines.push(`  const v${k} = ${k};`);
  lines.push(`  const z = ${options.z};`, "}", "");
  return lines.join("\n");
}

interface CallOptions {
  arg: number;
}

function callFile(second: boolean, options: CallOptions): string {
  const arg = options.arg;
  const lines = ["function f() {", `  g(${arg}); // @ts-ignore`];
  for (let k = 1; k <= 12; k++) lines.push(`  const v${k} = ${k};`);
  if (second) lines.push("  // @ts-ignore");
  lines.push("  const z = 1;", "}", "");
  return lines.join("\n");
}

test("review: a hunk is tiered for a suppression only when it adds one", async () => {
  const block = repoWith({ "a.ts": "export function f() {\n  return 1;\n}\n" });
  write(block, { "a.ts": "export function f() {\n  /* eslint-disable\n     no-console */\n  return 1;\n}\n" });
  const blockUnits = await reviewUnits(block, { patterns: [], policy: EMPTY_POLICY, base: "HEAD" });
  assert.deepEqual(blockUnits.map((unit) => ({ tier: unit.tier, why: unit.why })), [{ tier: "high", why: "f: new suppression" }]);

  const readded = repoWith({ "a.ts": callFile(false, { arg: 1 }) });
  write(readded, { "a.ts": callFile(true, { arg: 2 }) });
  const units = await reviewUnits(readded, { patterns: [], policy: EMPTY_POLICY, base: "HEAD" });
  assert.deepEqual(units.map((unit) => ({ tier: unit.tier, why: unit.why })), [
    { tier: "mid", why: "code changed" },
    { tier: "high", why: "f: new suppression" },
  ]);
});

test("review: only the hunk that adds a suppression is tiered for it", async () => {
  const repo = repoWith({ "a.ts": body(false, { z: 1 }) });
  write(repo, { "a.ts": body(true, { z: 2 }) });
  const units = await reviewUnits(repo, { patterns: [], policy: EMPTY_POLICY, base: "HEAD" });
  assert.deepEqual(units.map((unit) => ({ file: unit.file, tier: unit.tier, why: unit.why })), [
    { file: "a.ts", tier: "high", why: "f: new suppression" },
    { file: "a.ts", tier: "mid", why: "code changed" },
  ]);
});

test("review: an edit inside a multi-line top-level literal is named <top-level>", async () => {
  const repo = repoWith({ "a.ts": "run(`\n  one\n  five\n  six\n`);\n" });
  write(repo, { "a.ts": "run(`\n  one\n  FIVE\n  six\n`);\n" });
  const units = await reviewUnits(repo, { patterns: [], policy: EMPTY_POLICY, base: "HEAD" });
  assert.deepEqual(units.map((unit) => ({ entities: unit.entities, tier: unit.tier, why: unit.why })), [
    { entities: ["<top-level>"], tier: "mid", why: "code changed" },
  ]);
});

test("review: with --path, a changed file outside the pattern is left out", async () => {
  const repo = repoWith({ "a.ts": "export const a = 1;\n", "b.ts": "export const b = 1;\n" });
  write(repo, { "a.ts": "export const a = 2;\n", "b.ts": "export const b = 2;\n" });
  const units = await reviewUnits(repo, { patterns: [/^a\.ts$/], policy: EMPTY_POLICY, base: "HEAD" });
  assert.deepEqual(units.map((unit) => unit.file), ["a.ts"]);
});

test("review: a binary file with no code entities is low with its note", async () => {
  const repo = repoWith({ "bin.dat": "\u0000\u0001\u0002" });
  write(repo, { "bin.dat": "\u0000\u0009\u0003" });
  const units = await reviewUnits(repo, { patterns: [], policy: EMPTY_POLICY, base: "HEAD" });
  assert.deepEqual(units.map((unit) => ({ tier: unit.tier, why: unit.why })), [{ tier: "low", why: "binary file changed" }]);
});

test("review: a file that turns binary is high when an exported entity was deleted from it", async () => {
  const repo = repoWith({ "api.ts": "export function kept(): number {\n  return 1;\n}\n" });
  write(repo, { "api.ts": "\u0000\u0001\u0002" });
  const units = await reviewUnits(repo, { patterns: [], policy: EMPTY_POLICY, base: "HEAD" });
  assert.deepEqual(units.map((unit) => ({ tier: unit.tier, why: unit.why })), [{ tier: "high", why: "kept: exported, deleted" }]);
});

test("review: a file that turns binary is high when an exported entity moved out of it", async () => {
  const repo = repoWith({ "api.ts": "export function kept(): number {\n  return 1;\n}\n" });
  write(repo, { "api.ts": "\u0000\u0001\u0002", "other.ts": "export function kept(): number {\n  return 1;\n}\n" });
  const units = await reviewUnits(repo, { patterns: [], policy: EMPTY_POLICY, base: "HEAD" });
  assert.equal(units.find((unit) => unit.file === "api.ts")?.tier, "high");
});

test("review: a renamed file with an unchanged exported entity is low, the entity arriving does not tier it", async () => {
  const repo = repoWith({ "old.ts": "export function kept(): number {\n  return 1;\n}\n" });
  git({ cwd: repo, args: ["mv", "old.ts", "moved.ts"] });
  const units = await reviewUnits(repo, { patterns: [], policy: EMPTY_POLICY, base: "HEAD" });
  assert.equal(units.find((unit) => unit.file === "moved.ts")?.tier, "low");
});

test("review: a binary file that becomes text with code is mid, the code it gained is not a binary note", async () => {
  const repo = repoWith({ "a.ts": "\u0000\u0001\u0002" });
  write(repo, { "a.ts": "export function added(): number {\n  return 1;\n}\n" });
  const units = await reviewUnits(repo, { patterns: [], policy: EMPTY_POLICY, base: "HEAD" });
  assert.deepEqual(units.map((unit) => ({ tier: unit.tier, why: unit.why })), [{ tier: "mid", why: "code changed" }]);
});
