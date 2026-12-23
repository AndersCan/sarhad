// `edit: ["<top-level>"]` in a real git repo: what `split callers`, `scopes`, `start` and `check` each say about it.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { tmpdir } from "node:os";

const CLI = fileURLToPath(new URL("./cli.ts", import.meta.url));

interface Row {
  file: string;
  path: string;
  agents: string[];
  creep: boolean;
  overlap: boolean;
}

interface Report {
  changes: Row[];
  planHints: { entry: string; edit: string[]; add: string[] }[];
}

const FILES: Record<string, string> = {
  "tsconfig.json": '{ "compilerOptions": { "strict": true, "target": "es2022", "module": "nodenext", "skipLibCheck": true, "types": [] }, "include": ["src"] }\n',
  "src/lib.ts": "export function f(n: number): number {\n  return n;\n}\n",
  "src/run.ts": 'import { f } from "./lib.js";\nf(1);\nexport function g(): number {\n  return f(2);\n}\nf(3);\n',
};

const NAMED = 'src/run.ts: { edit: ["<top-level>"] }\n';

interface RunOptions {
  repo: string;
}

interface Run {
  status: number | undefined;
  stdout: string;
}

function git(args: string[], options: RunOptions): void {
  const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
  const run = spawnSync("git", args, { cwd: options.repo, encoding: "utf8", env });
  assert.equal(run.status, 0, run.stderr);
}

function sarhad(args: string[], options: RunOptions): Run {
  const run = spawnSync(process.execPath, [CLI, ...args], { cwd: options.repo, encoding: "utf8", timeout: 60_000 });
  return { status: run.status ?? undefined, stdout: run.stdout };
}

function writeScopes(repo: string, scopes: Record<string, string>): void {
  mkdirSync(join(repo, ".scopes"), { recursive: true });
  for (const [agent, text] of Object.entries(scopes)) writeFileSync(join(repo, ".scopes", `${agent}.yaml`), text);
}

function repoWith(scopes: Record<string, string>): string {
  const repo = mkdtempSync(join(tmpdir(), "sarhad-named-"));
  mkdirSync(join(repo, "src"));
  for (const [file, text] of Object.entries(FILES)) writeFileSync(join(repo, file), text);
  writeScopes(repo, scopes);
  git(["init", "-q"], { repo });
  git(["add", "-A"], { repo });
  git(["commit", "-qm", "base"], { repo });
  return repo;
}

interface ReplaceOptions {
  from: string;
  to: string;
}

function replaceIn(repo: string, options: ReplaceOptions): void {
  const path = join(repo, "src/run.ts");
  const text = readFileSync(path, "utf8");
  assert.ok(text.includes(options.from));
  writeFileSync(path, text.replace(options.from, options.to));
}

function reportOf(repo: string): Report {
  return JSON.parse(sarhad(["check", ".", "--json"], { repo }).stdout);
}

test("the scopes split callers writes let each chunk change its top-level call sites", () => {
  const repo = repoWith({});
  const out = mkdtempSync(join(tmpdir(), "sarhad-named-out-"));
  const split = sarhad(["split", "callers", ".", "--symbol", "src/lib.ts::f", "--max-tokens", "200", "--out", out], { repo });
  assert.equal(split.status, 0, split.stdout);
  const chunks = ["chunk-01", "chunk-02"].map((name) => readFileSync(join(out, `${name}.yaml`), "utf8"));
  assert.deepEqual(chunks, ['src/run.ts: { edit: ["<top-level>"] }\n', "src/run.ts: { edit: [g] }\n"]);
  writeScopes(repo, { one: chunks[0], two: chunks[1] });
  assert.equal(sarhad(["scopes", "."], { repo }).status, 0);
  assert.equal(sarhad(["start", "."], { repo }).status, 0);
  replaceIn(repo, { from: "f(1);", to: "f(10);" });
  replaceIn(repo, { from: "f(2);", to: "f(20);" });
  replaceIn(repo, { from: "f(3);", to: "f(30);" });
  const check = sarhad(["check", "."], { repo });
  assert.equal(check.status, 0, check.stdout);
  const claimed = reportOf(repo).changes.map((row) => [row.path, row.agents, row.overlap]);
  assert.deepEqual(claimed, [["<top-level>", ["one"], false], ["g", ["two"], false]]);
});

test("two agents that name <top-level> in one file: scopes gives an ERROR, and check an OVERLAP", () => {
  const repo = repoWith({ alpha: NAMED, beta: NAMED });
  const scopes = sarhad(["scopes", "."], { repo });
  assert.equal(scopes.status, 1);
  assert.match(scopes.stdout, /ERROR +src\/run\.ts.*alpha and beta both edit <top-level>/);
  const { findings } = JSON.parse(sarhad(["scopes", ".", "--json"], { repo }).stdout);
  assert.deepEqual(findings.map((finding: { message: string }) => finding.message), ["alpha and beta both edit <top-level>"]);
  sarhad(["start", "."], { repo });
  replaceIn(repo, { from: "f(1);", to: "f(10);" });
  assert.match(sarhad(["check", "."], { repo }).stdout, /<top-level>.*OVERLAP \(alpha, beta\)/);
  const [row] = reportOf(repo).changes;
  assert.deepEqual([row.agents, row.overlap, row.creep], [["alpha", "beta"], true, false]);
});

test("check hints the <top-level> name for a refused statement, and start --replan with it clears the CREEP", () => {
  const repo = repoWith({ alpha: "src/run.ts: { edit: [g] }\n" });
  assert.equal(sarhad(["start", "."], { repo }).status, 0);
  replaceIn(repo, { from: "f(1);", to: "f(10);" });
  assert.equal(sarhad(["check", "."], { repo }).status, 1);
  const [hint] = reportOf(repo).planHints;
  assert.deepEqual([hint.edit, hint.add, hint.entry], [["<top-level>"], [], 'src/run.ts: { edit: [g, "<top-level>"] }']);
  writeScopes(repo, { alpha: `${hint.entry}\n` });
  assert.equal(sarhad(["start", "--replan", "."], { repo }).status, 0);
  assert.equal(sarhad(["check", "."], { repo }).status, 0);
});
