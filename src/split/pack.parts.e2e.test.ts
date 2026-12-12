import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { EMPTY_POLICY } from "./tiers.ts";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { reviewUnits } from "./sources.ts";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { tmpdir } from "node:os";

const CLI = fileURLToPath(new URL("../cli.ts", import.meta.url));

interface JsonReport { chunks: { units: { entities: string[] }[] }[]; warnings: string[] }

interface SarhadOptions {
  cwd: string;
}

interface GitOptions {
  args: string[];
}

function sarhad(args: string[], options: SarhadOptions) {
  return spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", cwd: options.cwd, timeout: 60_000 });
}

function git(cwd: string, options: GitOptions) {
  const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
  const run = spawnSync("git", options.args, { cwd, encoding: "utf8", timeout: 60_000, env });
  return run.stdout.trim();
}

function repoWith(files: Record<string, string>): string {
  const repo = mkdtempSync(join(tmpdir(), "sarhad-split-"));
  git(repo, { args: ["init", "-q", "-b", "main"] });
  write(repo, files);
  git(repo, { args: ["add", "-A"] });
  git(repo, { args: ["commit", "-qm", "base"] });
  return repo;
}

function write(repo: string, files: Record<string, string>): void {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(repo, path, ".."), { recursive: true });
    writeFileSync(join(repo, path), text);
  }
}

test("parts: a hunk that deletes many entities is cut into parts within budget", () => {
  const functions = Array.from({ length: 30 }, (_, index) => {
    const number = String(index + 1).padStart(2, "0");
    const ordinal = index + 1;
    return `function aVeryLongFunctionNameNumber${number}ThatKeepsGoing() {\n  return ${ordinal};\n}\n`;
  }).join("");
  const repo = repoWith({ "a.ts": functions });
  write(repo, { "a.ts": "export const x = 1;\n" });
  const run = sarhad(["split", "review", "--max-tokens", "300", "--json"], { cwd: repo });
  assert.equal(run.status, 0, run.stderr);
  const result: JsonReport = JSON.parse(run.stdout);
  assert.deepEqual(result.warnings.filter((warning) => warning.includes("over --max-tokens")), []);
  const count = result.chunks.length;
  assert.ok(count < 20, `${count} chunks`);
  for (const chunk of result.chunks) {
    for (const unit of chunk.units) {
      const named = unit.entities.length;
      assert.ok(named < 30, `${named} entities`);
    }
  }
});

test("parts: a hunk's removed entities pin the rows that remove each one", async () => {
  const repo = repoWith({ "a.ts": "// keep one\n// keep two\nfunction one(): number {\n  return 1;\n}\nfunction two(): number {\n  return 2;\n}\nfunction after(): number {\n  return 3;\n}\n" });
  write(repo, { "a.ts": "// keep one\n// keep two\nfunction after(): number {\n  return 4;\n}\n" });
  const units = await reviewUnits(repo, { patterns: [], policy: EMPTY_POLICY, base: "HEAD" });
  assert.equal(units.length, 1);
  assert.deepEqual(units[0].removedRows, { one: { start: 3, end: 5 }, two: { start: 6, end: 8 } });
});

test("parts: an entity whose separate hunks land in different chunks gets a WARN", () => {
  const body = Array.from({ length: 60 }, (_, index) => `  const v${index} = p${index} * 2 + ${index};`);
  const original = [`export function a(x: number): number {`, ...body, `  return x;`, `}`, ""].join("\n");
  const repo = repoWith({ "f.ts": original });
  const edited = [...body];
  edited[1] = `  const v1 = q1 * 2 + 1;`;
  edited[54] = `  const v54 = q54 * 2 + 54;`;
  write(repo, { "f.ts": [`export function a(x: number): number {`, ...edited, `  return x;`, `}`, ""].join("\n") });
  const run = sarhad(["split", "review", "--max-tokens", "300", "--json"], { cwd: repo });
  assert.equal(run.status, 0, run.stderr);
  const result: JsonReport = JSON.parse(run.stdout);
  const count = result.chunks.length;
  assert.equal(count, 2, `${count} chunks`);
  const warnings = result.warnings.join("; ");
  assert.ok(result.warnings.includes("a in f.ts is spread over chunks 1, 2"), `warnings: ${warnings}`);
});

test("parts: an entity that starts on the previous entity's last line shares its unit", () => {
  const spanning = repoWith({ "a.ts": "export function first() {\n  return 1;\n} export function second(input: string, other: number): string {\n  const doubled = input + input;\n  const tripled = doubled + input;\n  return tripled + String(other);\n}\n" });
  const spanRun = sarhad(["split", "implement", ".", "--max-tokens", "300", "--json"], { cwd: spanning });
  assert.equal(spanRun.status, 0, spanRun.stderr);
  const spanResult: JsonReport = JSON.parse(spanRun.stdout);
  const spanUnits = spanResult.chunks.flatMap((chunk) => chunk.units);
  assert.deepEqual(spanUnits.map((unit) => unit.entities), [["first", "second"]]);
  const declared = repoWith({ "a.ts": "export const a = 1; export const b = () => {\n  return a;\n};\n" });
  const declaredRun = sarhad(["split", "implement", ".", "--max-tokens", "300", "--json"], { cwd: declared });
  assert.equal(declaredRun.status, 0, declaredRun.stderr);
  const declaredResult: JsonReport = JSON.parse(declaredRun.stdout);
  const declaredUnits = declaredResult.chunks.flatMap((chunk) => chunk.units);
  assert.deepEqual(declaredUnits.map((unit) => unit.entities), [["a", "b"]]);
});

test("parts: a deleted or moved-away file is cut into parts within budget", () => {
  const functions = Array.from({ length: 30 }, (_, index) => {
    const number = String(index + 1).padStart(2, "0");
    const ordinal = index + 1;
    return `export function aVeryLongFunctionNameNumber${number}ThatKeepsGoing() {\n  return ${ordinal};\n}\n`;
  }).join("");
  const deleted = repoWith({ "a.ts": functions });
  git(deleted, { args: ["rm", "-q", "a.ts"] });
  const moved = repoWith({ "a.ts": functions });
  git(moved, { args: ["mv", "a.ts", "b.ts"] });
  write(moved, { "a.ts": "export const x = 1;\n" });
  git(moved, { args: ["add", "-A"] });
  for (const repo of [deleted, moved]) {
    const run = sarhad(["split", "review", "--max-tokens", "300", "--json"], { cwd: repo });
    assert.equal(run.status, 0, run.stderr);
    const result: JsonReport = JSON.parse(run.stdout);
    assert.deepEqual(result.warnings.filter((warning) => warning.includes("over --max-tokens")), []);
    const count = result.chunks.length;
    assert.ok(count < 20, `${count} chunks`);
  }
});
