import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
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

function git(options: GitOptions): void {
  const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
  spawnSync("git", options.args, { cwd: options.cwd, encoding: "utf8", timeout: 60_000, env });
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

async function reviewed(repo: string) {
  const units = await reviewUnits(repo, { patterns: [], policy: EMPTY_POLICY, base: "HEAD" });
  units.sort((left, right) => (left.file < right.file ? -1 : left.file > right.file ? 1 : (left.rows.find((row) => row.line)?.line ?? 0) - (right.rows.find((row) => row.line)?.line ?? 0)));
  return units.map((unit) => [unit.file, unit.entities, unit.tier, unit.why]);
}

test("split review: a unit's spans give the line range of each entity it names", async () => {
  const repo = repoWith({ "src/a.ts": "export function a(): number {\n  return 1;\n}\nfunction b(): number {\n  return 2;\n}\n" });
  write(repo, { "src/a.ts": "export function a(): number {\n  return 1;\n}\nfunction b(): number {\n  return 3;\n}\n" });
  const units = await reviewUnits(repo, { patterns: [], policy: EMPTY_POLICY, base: "HEAD" });
  assert.equal(units.length, 1);
  assert.deepEqual(units[0].entities, ["b"]);
  assert.deepEqual(units[0].spans, { b: { start: 4, end: 6 } });
});

test("split review: a hunk in the body of a function whose declaration also changed is not high", async () => {
  const body = Array.from({ length: 10 }, (_, index) => `  const v${index} = a + ${index};`).join("\n");
  const repo = repoWith({ "f.ts": `export function f(a: number): number {\n${body}\n  return a;\n}\n` });
  const edited = body.replace("a + 9", "a * 9");
  write(repo, { "f.ts": `export function f(a: number, b: number): number {\n${edited}\n  return a;\n}\n` });
  assert.deepEqual(await reviewed(repo), [["f.ts", ["f"], "high", "f: exported, declaration changed"], ["f.ts", ["f"], "mid", "code changed"]]);
});

test("split review: a change to a multi-line declaration's second line is a declaration change", async () => {
  const repo = repoWith({ "g.ts": "export function g(\n  a: number,\n  b: number,\n): number {\n  return a + b;\n}\n" });
  write(repo, { "g.ts": "export function g(\n  a: string,\n  b: number,\n): number {\n  return a + b;\n}\n" });
  assert.deepEqual(await reviewed(repo), [["g.ts", ["g"], "high", "g: exported, declaration changed"]]);
});

test("split review: a line added inside a multi-line declaration is a declaration change", async () => {
  const repo = repoWith({ "p.ts": "export function p(\n  a: number,\n): number {\n  return a;\n}\n" });
  write(repo, { "p.ts": "export function p(\n  a: number,\n  b: number,\n): number {\n  return a;\n}\n" });
  assert.deepEqual(await reviewed(repo), [["p.ts", ["p"], "high", "p: exported, declaration changed"]]);
});

test("split review: a change to only a function's first or last line names it", async () => {
  const repo = repoWith({ "h.ts": "function a() {\n  return 1;\n}\n\nfunction b() {\n  return 2;\n}\n" });
  write(repo, { "h.ts": "function a() {\n  return 1;\n}\n\nfunction b(): number {\n  return 2;\n} // end\n" });
  assert.deepEqual((await reviewed(repo)).map((unit) => unit[1]), [["b"]]);
});

test("split review: an edit inside one function does not name the function after it", async () => {
  const repo = repoWith({ "k.ts": "function a() {\n  return 1;\n}\n\nfunction b() {\n  return 2;\n}\n" });
  write(repo, { "k.ts": "function a() {\n  return 5;\n}\n\nfunction b() {\n  return 2;\n}\n" });
  assert.deepEqual((await reviewed(repo)).map((unit) => unit[1]), [["a"]]);
});

test("split review: the hunk that removes a moved entity from its old file is named by it and high", async () => {
  const repo = repoWith({ "del.ts": "export function gone(a: number) {\n  return a * 7;\n}\n", "keep.ts": "export function stay() {\n  return 1;\n}\n" });
  rmSync(join(repo, "del.ts"));
  write(repo, { "keep.ts": "export function stay() {\n  return 1;\n}\nexport function gone(a: number) {\n  return a * 7;\n}\n" });
  assert.deepEqual(await reviewed(repo), [
    ["del.ts", ["gone"], "high", "gone: exported, moved"],
    ["keep.ts", ["gone"], "high", "gone: exported, moved"],
  ]);
});

/** A declaration over several lines, each indented so its whitespace outweighs its tokens. */
function nDeclared(last: string): string {
  const indent = " ".repeat(20);
  return `export function n(\n${indent}a: number,\n${indent}b: number,\n${indent}): ${last} {\n  return 1;\n}\n`;
}

function longDeclared(brace: string): string {
  const params = Array.from({ length: 7 }, (_, index) => `  p${index}: number,\n`).join("");
  return `export function p(\n${params}  q: number,\n)\n${brace}\n  return 1;\n}\n`;
}

test("split review: a change to a multi-line declaration's last line is a declaration change", async () => {
  const repo = repoWith({ "n.ts": nDeclared("number") });
  write(repo, { "n.ts": nDeclared("string") });
  assert.deepEqual(await reviewed(repo), [["n.ts", ["n"], "high", "n: exported, declaration changed"]]);
});

test("split review: a brace line after a declaration is not in its header, even when another hunk changes the header", async () => {
  const repo = repoWith({ "r.ts": longDeclared("{") });
  write(repo, { "r.ts": longDeclared("{ // open").replace("p0: number", "p0: string") });
  assert.deepEqual((await reviewed(repo)).map((unit) => unit[2]), ["high", "mid"]);
});

test("split review: a change to the brace after a long declaration is not a declaration change", async () => {
  const repo = repoWith({ "p.ts": longDeclared("{") });
  write(repo, { "p.ts": longDeclared("{ // open") });
  assert.deepEqual((await reviewed(repo)).map((unit) => unit[2]), ["low"]);
});

test("split review: removing an exported function, not moving it, is named by it and high", async () => {
  const repo = repoWith({ "q.ts": "export function gone(a: number) {\n  return a;\n}\n\nfunction keep() {\n  return 1;\n}\n" });
  write(repo, { "q.ts": "function keep() {\n  return 1;\n}\n" });
  assert.deepEqual(await reviewed(repo), [["q.ts", ["gone"], "high", "gone: exported, deleted"]]);
});

test("split review: a removal is not named by another file's entity on the same lines", async () => {
  const repo = repoWith({ "del.ts": "export function gone(a: number) {\n  return a * 7;\n}\n", "keep.ts": "export function stay() {\n  return 1;\n}\n", "other.ts": "export function x() {\n  return 1;\n}\n" });
  rmSync(join(repo, "del.ts"));
  write(repo, { "other.ts": "export function x() {\n  return 2;\n}\n", "keep.ts": "export function stay() {\n  return 1;\n}\nexport function gone(a: number) {\n  return a * 7;\n}\n" });
  assert.deepEqual((await reviewed(repo)).map((unit) => [unit[0], unit[1]]), [["del.ts", ["gone"]], ["keep.ts", ["gone"]], ["other.ts", ["x"]]]);
});
