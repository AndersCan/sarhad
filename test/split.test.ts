import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { HELP, parseArgs, USAGE } from "../src/args.ts";
import assert from "node:assert/strict";
import { estimateTokens } from "../src/split/tokens.ts";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { tmpdir } from "node:os";

const CLI = fileURLToPath(new URL("../src/cli.ts", import.meta.url));

function sarhad(args: string[], cwd: string) {
  return spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", cwd, timeout: 60_000 });
}

function git(cwd: string, args: string[]) {
  const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
  const run = spawnSync("git", args, { cwd, encoding: "utf8", timeout: 60_000, env });
  return run.stdout.trim();
}

function repoWith(files: Record<string, string>): string {
  const repo = mkdtempSync(join(tmpdir(), "sarhad-split-"));
  git(repo, ["init", "-q", "-b", "main"]);
  write(repo, files);
  git(repo, ["add", "-A"]);
  git(repo, ["commit", "-qm", "base"]);
  return repo;
}

function write(repo: string, files: Record<string, string>): void {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(repo, path, ".."), { recursive: true });
    writeFileSync(join(repo, path), text);
  }
}

function functions(prefix: string, count: number): string {
  return Array.from({ length: count }, (_, index) => `export function ${prefix}${index}(value: number): number {\n  const doubled = value * ${index + 2};\n  return doubled + ${index};\n}\n`).join("\n");
}

interface JsonUnit { file: string; lines?: [number, number]; entities: string[]; tokens: number; tier?: string; why?: string; part?: string }
interface JsonChunk { id: number; tier?: string; note?: string; tokens: number; file?: string; scope?: Record<string, unknown>; units: JsonUnit[] }
interface JsonReport { mode: string; maxTokens: number; base?: string; totalTokens: number; chunks: JsonChunk[]; warnings: string[] }

function report(run: { stdout: string; stderr: string; status: number | null }): JsonReport {
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(run.stdout);
}

test("parseArgs: split takes a mode, a repo and its options", () => {
  assert.deepEqual(parseArgs(["split", "review", "--max-tokens", "8000"]),
    { ok: true, cmd: { kind: "split", mode: "review", repo: ".", maxTokens: 8000, json: false, paths: [] } });
  assert.deepEqual(parseArgs(["split", "implement", "r", "--max-tokens", "500", "--path", "src/**", "--path", "lib/*.ts", "--out", "o", "--json"]),
    { ok: true, cmd: { kind: "split", mode: "implement", repo: "r", maxTokens: 500, json: true, paths: ["src/**", "lib/*.ts"], out: "o" } });
  assert.deepEqual(parseArgs(["split", "review", "--max-tokens", "900", "--base", "main", "--tiers", "t.yaml"]),
    { ok: true, cmd: { kind: "split", mode: "review", repo: ".", maxTokens: 900, json: false, paths: [], base: "main", tiers: "t.yaml" } });
});

test("parseArgs: split refuses what it cannot run", () => {
  const refused = (argv: string[], message: string) => assert.deepEqual(parseArgs(argv), { ok: false, error: { message, usage: USAGE.split } });
  refused(["split", "--max-tokens", "9"], "split needs a mode: review, conflict, implement or callers");
  refused(["split", "merge", "--max-tokens", "9"], 'unknown split mode "merge" (use review, conflict, implement or callers)');
  refused(["split", "review"], "split needs --max-tokens <n>");
  refused(["split", "review", "--max-tokens", "1e3"], '--max-tokens must be a positive whole number, not "1e3"');
  refused(["split", "review", "--max-tokens", "0"], '--max-tokens must be a positive whole number, not "0"');
  refused(["split", "review", "--max-tokens", "9".repeat(400)], `--max-tokens must be at most ${Number.MAX_SAFE_INTEGER}`);
  refused(["split", "conflict", "--max-tokens", "9", "--base", "main"], "--base is for split review, not conflict");
  refused(["split", "implement", "--max-tokens", "9", "--tiers", "t.yaml"], "--tiers is for split review, not implement");
  refused(["split", "review", "a", "b", "--max-tokens", "9"], 'split takes one <repo>; extra argument "b"');
  assert.deepEqual(parseArgs(["check", "--max-tokens", "9"]), { ok: false, error: { message: 'unknown option "--max-tokens" for check', usage: USAGE.check } });
});

test("parseArgs: after --, the command word is what an unknown option is blamed against", () => {
  // After --, "--json" is a positional: the command word, so it is an unknown command.
  assert.deepEqual(parseArgs(["--bogus", "--", "--json"]), { ok: false, error: { message: 'unknown command "--json"', usage: USAGE.general } });
});

test("split review: tiers first, every chunk within budget, untracked files included", () => {
  const repo = repoWith({
    "src/api.ts": "export function parse(text: string): string {\n  return text.trim();\n}\n\nfunction helper(n: number) {\n  return n + 1;\n}\n",
    "src/many.ts": functions("f", 30),
    "README.md": "# demo\n",
  });
  write(repo, {
    "src/api.ts": "export function parse(text: string, strict: boolean): string {\n  return strict ? text : text.trim();\n}\n\nfunction helper(n: number) {\n  return n + 2;\n}\n",
    "src/many.ts": functions("g", 30),
    "src/new.ts": "export const created = 1;\n",
    "empty.txt": "",
    "README.md": "# demo\n\nMore words.\n",
  });
  const result = report(sarhad(["split", "review", "--max-tokens", "600", "--json"], repo));
  assert.equal(result.mode, "review");
  assert.equal(result.base, git(repo, ["rev-parse", "HEAD"]));
  for (const chunk of result.chunks) assert.ok(chunk.tokens <= 600, `chunk ${chunk.id}: ${chunk.tokens}`);
  assert.ok(result.chunks.length > 1);
  assert.equal(result.chunks[0].tier, "high");
  const tiers = result.chunks.map((chunk) => chunk.tier);
  assert.deepEqual(tiers, [...tiers].sort((left, right) => ["high", "mid", "low"].indexOf(left!) - ["high", "mid", "low"].indexOf(right!)));
  for (const chunk of result.chunks) for (const unit of chunk.units) assert.equal(unit.tier, chunk.tier);
  const units = result.chunks.flatMap((chunk) => chunk.units);
  const parse = units.find((unit) => unit.entities.includes("parse"));
  assert.equal(parse?.tier, "high");
  assert.match(parse?.why ?? "", /parse: exported, declaration changed/);
  assert.ok(units.some((unit) => unit.file === "src/new.ts"), "untracked file is reviewed");
  assert.ok(units.some((unit) => unit.file === "README.md"));
  const text = sarhad(["split", "review", "--max-tokens", "600"], repo).stdout;
  assert.match(text, /^  empty\.txt  ~\d+  \(/m);
  const out = mkdtempSync(join(tmpdir(), "sarhad-split-out-"));
  sarhad(["split", "review", "--max-tokens", "600", "--out", out], repo);
  const written = readdirSync(out).map((name) => readFileSync(join(out, name), "utf8")).join("\n");
  assert.match(written, /## empty\.txt\n\n```diff\nnew empty file\n```/);
});

test("split review: binary, empty, rename-only and mode-only files are low, with their note", () => {
  const repo = repoWith({ "old.ts": "export function kept(): number {\n  return 1;\n}\n", "mode.sh": "echo hi\n", "bin.dat": "\u0000\u0001\u0002" });
  git(repo, ["mv", "old.ts", "moved.ts"]);
  write(repo, { "empty.txt": "", "bin.dat": "\u0000\u0009\u0003" });
  spawnSync("chmod", ["+x", join(repo, "mode.sh")]);
  const units = report(sarhad(["split", "review", "--max-tokens", "600", "--json"], repo)).chunks.flatMap((chunk) => chunk.units);
  for (const [file, note] of [["moved.ts", "renamed from old.ts, content unchanged"], ["mode.sh", "mode changed"], ["empty.txt", "new empty file"], ["bin.dat", "binary file changed"]]) {
    const unit = units.find((candidate) => candidate.file === file);
    assert.ok(unit, `${file} is reviewed`);
    assert.equal(unit.tier, "low", `${file}: ${unit.why}`);
    assert.equal(unit.why, note, file);
  }
});

test("split review: a file that turns binary keeps the tier its exported deletion earns", () => {
  const repo = repoWith({ "api.ts": "export function kept(): number {\n  return 1;\n}\n" });
  write(repo, { "api.ts": "\u0000\u0001\u0002" });
  const units = report(sarhad(["split", "review", "--max-tokens", "600", "--json"], repo)).chunks.flatMap((chunk) => chunk.units);
  const unit = units.find((candidate) => candidate.file === "api.ts");
  assert.equal(unit?.tier, "high", unit?.why);
  assert.match(unit?.why ?? "", /exported, deleted/);
});

test("split review: a file that turns binary after an exported entity moved out of it is high", () => {
  const repo = repoWith({ "api.ts": "export function kept(): number {\n  return 1;\n}\n" });
  write(repo, { "api.ts": "\u0000\u0001\u0002", "other.ts": "export function kept(): number {\n  return 1;\n}\n" });
  const units = report(sarhad(["split", "review", "--max-tokens", "600", "--json"], repo)).chunks.flatMap((chunk) => chunk.units);
  const unit = units.find((candidate) => candidate.file === "api.ts");
  assert.equal(unit?.tier, "high", unit?.why);
});

test("split review --tiers: a binary path the policy names gets the tier it names", () => {
  const repo = repoWith({ "bin.dat": "\u0000\u0001\u0002" });
  write(repo, { "bin.dat": "\u0000\u0009\u0003", "tiers.yaml": "mid:\n  paths: [\"*.dat\"]\n  note: Check the payload.\n" });
  const units = report(sarhad(["split", "review", "--max-tokens", "600", "--tiers", "tiers.yaml", "--json"], repo)).chunks.flatMap((chunk) => chunk.units);
  const unit = units.find((candidate) => candidate.file === "bin.dat");
  assert.equal(unit?.tier, "mid", unit?.why);
  assert.equal(unit?.why, "path matches *.dat");
});

test("split review --tiers: a path forces the tier, the note travels with the chunk, --out writes files within budget", () => {
  const repo = repoWith({ "src/a.ts": "export const a = 1;\n", "docs/guide.md": "# guide\n" });
  write(repo, { "src/a.ts": "export const a = 2;\n", "docs/guide.md": "# guide\n\nstep one\n", "tiers.yaml": "low:\n  paths: [\"docs/**\", tiers.yaml]\n  note: Skim for typos only.\nhigh:\n  note: Read every caller.\n" });
  const out = join(repo, "..", `${repo.split("/").at(-1)}-out`);
  const result = report(sarhad(["split", "review", "--max-tokens", "300", "--tiers", "tiers.yaml", "--out", out, "--json"], repo));
  const low = result.chunks.find((chunk) => chunk.tier === "low");
  assert.equal(low?.note, "Skim for typos only.");
  assert.ok(low?.units.some((unit) => unit.file === "docs/guide.md" && unit.why === "path matches docs/**"));
  const written = readdirSync(out).sort();
  assert.deepEqual(written, result.chunks.map((chunk) => `chunk-${String(chunk.id).padStart(2, "0")}.md`));
  for (const chunk of result.chunks) {
    const text = readFileSync(chunk.file!, "utf8");
    assert.ok(estimateTokens(text) <= 300, `${chunk.file}: ${estimateTokens(text)}`);
    assert.match(text, /```diff\n@@ /);
  }
  assert.match(readFileSync(low!.file!, "utf8"), /Skim for typos only\./);
});

test("split review --tiers: ! globs send sources, contract tests and other tests to different tiers", () => {
  const repo = repoWith({ "README.md": "# app\n" });
  write(repo, {
    "src/a.ts": "export function a(): number {\n  return 1;\n}\n",
    "src/a.test.ts": "import { a } from \"./a.ts\";\nexport const checked = a() === 1;\n",
    "src/a.contract.test.ts": "import { a } from \"./a.ts\";\nexport const agreed = a() > 0;\n",
    "tiers.yaml": [
      "high:",
      "  paths: [\"**/*.ts\", \"!**/*.test.ts\"]",
      "mid:",
      "  paths: [\"**/*.contract.test.ts\"]",
      "low:",
      "  paths: [\"**/*.test.ts\", \"!**/*.contract.test.ts\"]",
      "",
    ].join("\n"),
  });
  const out = join(repo, "..", `${repo.split("/").at(-1)}-out`);
  const result = report(sarhad(["split", "review", "--max-tokens", "2000", "--tiers", "tiers.yaml", "--path", "src/**", "--out", out, "--json"], repo));
  const tiered = result.chunks.flatMap((chunk) => chunk.units.map((unit) => ({ file: unit.file, chunk: chunk.tier, tier: unit.tier, why: unit.why })));
  assert.deepEqual(tiered, [
    { file: "src/a.ts", chunk: "high", tier: "high", why: "path matches **/*.ts" },
    { file: "src/a.contract.test.ts", chunk: "mid", tier: "mid", why: "path matches **/*.contract.test.ts" },
    { file: "src/a.test.ts", chunk: "low", tier: "low", why: "path matches **/*.test.ts" },
  ]);
  const text = sarhad(["split", "review", "--max-tokens", "2000", "--tiers", "tiers.yaml", "--path", "src/**"], repo);
  assert.equal(text.status, 0, text.stderr);
  assert.doesNotMatch(text.stdout, /!\*\*/);
  for (const chunk of result.chunks) assert.doesNotMatch(readFileSync(chunk.file!, "utf8"), /!\*\*/);
});

test("split review: a tiers file with a tier of only ! globs is a usage error", () => {
  const repo = repoWith({ "a.ts": "export const a = 1;\n" });
  writeFileSync(join(repo, "t.yaml"), "low:\n  paths: [\"!**/*.md\"]\n");
  const run = sarhad(["split", "review", "--max-tokens", "500", "--tiers", "t.yaml"], repo);
  assert.equal(run.status, 2);
  assert.match(run.stderr, /t\.yaml: low: paths has only ! globs, so it matches nothing/);
});

test("split review --base: a branch is reviewed for what it added since its merge base", () => {
  const repo = repoWith({ "a.ts": "export const a = 1;\n", "b.ts": "export const b = 1;\n" });
  git(repo, ["checkout", "-qb", "topic"]);
  write(repo, { "b.ts": "export const b = 2;\n" });
  git(repo, ["commit", "-qam", "topic"]);
  git(repo, ["checkout", "-q", "main"]);
  write(repo, { "a.ts": "export const a = 2;\n" });
  git(repo, ["commit", "-qam", "main moves on"]);
  git(repo, ["checkout", "-q", "topic"]);
  const result = report(sarhad(["split", "review", "--max-tokens", "500", "--base", "main", "--json"], repo));
  const files = result.chunks.flatMap((chunk) => chunk.units.map((unit) => unit.file));
  assert.deepEqual(files, ["b.ts"]);
});

test("split review: a bad tiers file is a usage error", () => {
  const repo = repoWith({ "a.ts": "export const a = 1;\n" });
  writeFileSync(join(repo, "t.yaml"), "urgent:\n  note: x\n");
  const run = sarhad(["split", "review", "--max-tokens", "500", "--tiers", "t.yaml"], repo);
  assert.equal(run.status, 2);
  assert.match(run.stderr, /unknown tier "urgent"/);
});

test("split: a budget with no room for code is a usage error", () => {
  const repo = repoWith({ "a.ts": "export const a = 1;\n" });
  const run = sarhad(["split", "implement", "--max-tokens", "20"], repo);
  assert.equal(run.status, 2);
  assert.match(run.stderr, /leaves no room for code/);
});

test("split review --tiers: a tier note that leaves no room for code is a usage error", () => {
  const note = Array.from({ length: 300 }, () => "word").join(" ");
  const repo = repoWith({ "src/util.ts": "export const a = 1;\n" });
  write(repo, { "tiers.yaml": `high:\n  paths: ["src/auth/**"]\n  note: ${note}\n` });
  const run = sarhad(["split", "review", "--max-tokens", "400", "--tiers", "tiers.yaml", "--path", "src/**"], repo);
  assert.equal(run.status, 2);
  assert.match(run.stderr, /leaves no room for code/);
});

test("split conflict: one unit per conflict block, named by the entities it sits in", () => {
  const repo = repoWith({ "x.ts": "export function a() {\n  return 1;\n}\n\nexport function b() {\n  return 2;\n}\n", "n.txt": "base\n" });
  git(repo, ["checkout", "-qb", "other"]);
  write(repo, { "x.ts": "export function a() {\n  return 10;\n}\n\nexport function b() {\n  return 20;\n}\n", "n.txt": "other\n" });
  git(repo, ["commit", "-qam", "other"]);
  git(repo, ["checkout", "-q", "main"]);
  write(repo, { "x.ts": "export function a() {\n  return 11;\n}\n\nexport function b() {\n  return 22;\n}\n", "n.txt": "mine\n" });
  git(repo, ["commit", "-qam", "mine"]);
  git(repo, ["merge", "-q", "other"]);
  const result = report(sarhad(["split", "conflict", "--max-tokens", "2000", "--json"], repo));
  const units = result.chunks.flatMap((chunk) => chunk.units);
  assert.deepEqual(units.map((unit) => unit.file).sort(), ["n.txt", "x.ts"]);
  const code = units.find((unit) => unit.file === "x.ts");
  assert.deepEqual(code?.entities, ["a", "b"]);
  const text = sarhad(["split", "conflict", "--max-tokens", "2000"], repo);
  assert.match(text.stdout, /result: 1 chunk, ~\d+ tokens in 2 units, at most 2000 per chunk/);
});

interface Merge {
  files: Record<string, string>; // the base commit
  mine: Record<string, string>;  // committed on main
  other: Record<string, string>; // committed on a branch, then merged into main
  config?: Record<string, string>;
}

/** A repo left mid-merge, its conflicts unresolved. */
function conflicted(merge: Merge): string {
  const repo = repoWith(merge.files);
  for (const [key, value] of Object.entries(merge.config ?? {})) git(repo, ["config", key, value]);
  git(repo, ["checkout", "-qb", "other"]);
  write(repo, merge.other);
  git(repo, ["commit", "-qam", "other"]);
  git(repo, ["checkout", "-q", "main"]);
  write(repo, merge.mine);
  git(repo, ["commit", "-qam", "mine"]);
  git(repo, ["merge", "-q", "other"]);
  return repo;
}

function conflictUnits(repo: string): JsonUnit[] {
  return report(sarhad(["split", "conflict", "--max-tokens", "2000", "--json"], repo)).chunks.flatMap((chunk) => chunk.units);
}

/** A text file holding a literal 7-character `<<<<<<<` … `>>>>>>>` example before the line that conflicts. */
function markerExample(line: string): string {
  return `intro\n<<<<<<< literal example\nx\n>>>>>>> literal end\n\nline1\n${line}\nline3\nkeep\nkeep2\nkeep3\nkeep4\n`;
}

function pythonModule(value: number): string {
  return `import os\n\n\ndef f(x):\n    y = x + 1\n    z = y * ${value}\n    return z\n\n\ndef g():\n    return 2\n`;
}

function typescriptModule(value: number): string {
  return `export function a(): number {\n  return 1;\n}\n\nexport const LAST = ${value};\n`;
}

test("split conflict: markers are as long as the file's conflict-marker-size attribute", () => {
  for (const size of [10, 5]) {
    const attributes = `a.txt conflict-marker-size=${size}\n`;
    const repo = conflicted({ files: { ".gitattributes": attributes, "a.txt": markerExample("line2") }, mine: { "a.txt": markerExample("MAIN") }, other: { "a.txt": markerExample("OTHER") } });
    assert.deepEqual(conflictUnits(repo).map((unit) => unit.lines), [[4, 14]], `size ${size}`);
  }
});

test("split conflict: a conflict-marker-size of 0 or a bare `set` keeps the default size", () => {
  const plain = conflictUnits(conflicted({ files: { "a.txt": markerExample("line2") }, mine: { "a.txt": markerExample("MAIN") }, other: { "a.txt": markerExample("OTHER") } }));
  for (const attribute of ["a.txt conflict-marker-size=0\n", "a.txt conflict-marker-size\n"]) {
    const repo = conflicted({ files: { ".gitattributes": attribute, "a.txt": markerExample("line2") }, mine: { "a.txt": markerExample("MAIN") }, other: { "a.txt": markerExample("OTHER") } });
    assert.deepEqual(conflictUnits(repo), plain, attribute);
  }
});

test("split conflict: a block is named by the definition it sits in, whatever the conflict style", () => {
  const python = conflicted({ files: { "m.py": pythonModule(2) }, mine: { "m.py": pythonModule(4) }, other: { "m.py": pythonModule(3) } });
  assert.deepEqual(conflictUnits(python).map((unit) => unit.entities), [["f"]]);
  for (const style of ["merge", "diff3", "zdiff3"]) {
    const config = { "merge.conflictStyle": style };
    const repo = conflicted({ files: { "calc.ts": typescriptModule(1) }, mine: { "calc.ts": typescriptModule(2) }, other: { "calc.ts": typescriptModule(3) }, config });
    assert.deepEqual(conflictUnits(repo).map((unit) => unit.entities), [["LAST"]], style);
  }
});

test("split conflict: no unmerged files is nothing to split, exit 0", () => {
  const repo = repoWith({ "a.ts": "export const a = 1;\n" });
  const run = sarhad(["split", "conflict", "--max-tokens", "500"], repo);
  assert.equal(run.status, 0);
  assert.equal(run.stdout, "result: nothing to split (no unmerged files)\n");
});

test("split implement: chunks tile the files by entity and their scopes pass sarhad scopes", () => {
  const repo = repoWith({ "src/big.ts": functions("f", 40), "src/small.ts": "export const small = 1;\n", "notes.md": "# not code\n" });
  const out = mkdtempSync(join(tmpdir(), "sarhad-split-out-"));
  const result = report(sarhad(["split", "implement", "--max-tokens", "700", "--out", out, "--json"], repo));
  const units = result.chunks.flatMap((chunk) => chunk.units);
  assert.ok(!units.some((unit) => unit.file === "notes.md"), "with no --path, only files sarhad parses");
  const big = units.filter((unit) => unit.file === "src/big.ts");
  assert.deepEqual(big.flatMap((unit) => unit.entities), Array.from({ length: 40 }, (_, index) => `f${index}`));
  assert.equal(big[0].lines?.[0], 1);
  assert.equal(big.at(-1)?.lines?.[1], functions("f", 40).split("\n").length - 1);
  for (const [index, unit] of big.entries()) if (index > 0) assert.equal(unit.lines?.[0], big[index - 1].lines![1] + 1);
  for (const chunk of result.chunks) assert.ok(chunk.tokens <= 700, `chunk ${chunk.id}: ${chunk.tokens}`);
  mkdirSync(join(repo, ".scopes"));
  for (const name of readdirSync(out).filter((file) => file.endsWith(".yaml"))) cpSync(join(out, name), join(repo, ".scopes", name));
  const scopes = sarhad(["scopes", "--json"], repo);
  assert.equal(scopes.status, 0, scopes.stdout);
  assert.equal(JSON.parse(scopes.stdout).findings.filter((finding: { level: string }) => finding.level === "ERROR").length, 0);
});

test("split implement --path: any file type, untracked included", () => {
  const repo = repoWith({ "notes.md": "# notes\n" });
  write(repo, { "draft.md": "# draft\n" });
  const result = report(sarhad(["split", "implement", "--max-tokens", "500", "--path", "*.md", "--json"], repo));
  assert.deepEqual(result.chunks.flatMap((chunk) => chunk.units.map((unit) => unit.file)), ["draft.md", "notes.md"]);
  assert.deepEqual(result.chunks[0].scope, { "draft.md": "any", "notes.md": "any" });
});

test("split implement --out: a rerun removes the chunk files of the run before, and only those", () => {
  const repo = repoWith({ "src/big.ts": functions("f", 40) });
  const out = mkdtempSync(join(tmpdir(), "sarhad-split-out-"));
  writeFileSync(join(out, "notes.md"), "mine\n");
  assert.ok(report(sarhad(["split", "implement", "--max-tokens", "400", "--out", out, "--json"], repo)).chunks.length > 9);
  const result = report(sarhad(["split", "implement", "--max-tokens", "8000", "--out", out, "--json"], repo));
  assert.equal(result.chunks.length, 1);
  assert.deepEqual(readdirSync(out).sort(), ["chunk-01.md", "chunk-01.yaml", "notes.md"]);
});

test("split --out inside the repo: a rerun does not split the chunk files it wrote", () => {
  const repo = repoWith({ "a.ts": "export const a = 1;\n" });
  write(repo, { "a.ts": "export const a = 2;\n" });
  for (let run = 0; run < 2; run++) {
    const files = report(sarhad(["split", "review", "--max-tokens", "500", "--out", "plan", "--json"], repo)).chunks.flatMap((chunk) => chunk.units.map((unit) => unit.file));
    assert.deepEqual(files, ["a.ts"]);
  }
  const implement = report(sarhad(["split", "implement", "--max-tokens", "500", "--path", "**", "--out", "plan", "--json"], repo));
  assert.deepEqual(implement.chunks.flatMap((chunk) => chunk.units.map((unit) => unit.file)), ["a.ts"]);
});

test("split --out: a tracked chunk file is the repo's own and a run leaves it, an untracked one goes", () => {
  const repo = repoWith({ "docs/chunk-07.md": "kept\n" });
  write(repo, { "docs/chunk-08.md": "leftover\n" });
  const run = sarhad(["split", "review", "--max-tokens", "500", "--out", "docs", "--json"], repo);
  assert.equal(run.status, 0);
  assert.deepEqual(readdirSync(join(repo, "docs")).sort(), ["chunk-07.md"]);
  assert.equal(readFileSync(join(repo, "docs", "chunk-07.md"), "utf8"), "kept\n");
});

test("split --out .: a rerun at the repo root does not split the chunk files it wrote", () => {
  const repo = repoWith({ "a.ts": "export const a = 1;\n" });
  write(repo, { "a.ts": "export const a = 2;\n" });
  for (let run = 0; run < 2; run++) {
    const files = report(sarhad(["split", "review", "--max-tokens", "500", "--out", ".", "--json"], repo)).chunks.flatMap((chunk) => chunk.units.map((unit) => unit.file));
    assert.deepEqual(files, ["a.ts"]);
  }
});

test("split: nothing to split says when --path matched none of what there was", () => {
  const repo = repoWith({ "a.ts": "export const a = 1;\n" });
  function nothing(mode: string) {
    return sarhad(["split", mode, "--max-tokens", "500", "--path", "nomatch/**"], repo).stdout;
  }
  assert.equal(nothing("review"), "result: nothing to split (no changes since the base)\n");
  assert.equal(nothing("conflict"), "result: nothing to split (no unmerged files)\n");
  assert.equal(nothing("implement"), "result: nothing to split (--path matched no non-empty text file)\n");
  write(repo, { "a.ts": "export const a = 2;\n" });
  assert.equal(nothing("review"), "result: nothing to split (--path matched none of the changes since the base)\n");
});

test("split conflict: --path matching no unmerged file says so", () => {
  const repo = repoWith({ "a.ts": "export const a = 1;\n" });
  git(repo, ["checkout", "-qb", "other"]);
  write(repo, { "a.ts": "export const a = 10;\n" });
  git(repo, ["commit", "-qam", "other"]);
  git(repo, ["checkout", "-q", "main"]);
  write(repo, { "a.ts": "export const a = 11;\n" });
  git(repo, ["commit", "-qam", "mine"]);
  git(repo, ["merge", "-q", "other"]);
  const run = sarhad(["split", "conflict", "--max-tokens", "500", "--path", "nomatch/**"], repo);
  assert.equal(run.stdout, "result: nothing to split (--path matched none of the unmerged files)\n");
});

test("split review --base: a rev git cannot resolve is git's own error, exit 2", () => {
  const repo = repoWith({ "a.ts": "export const a = 1;\n" });
  const run = sarhad(["split", "review", "--max-tokens", "500", "--base", "nosuch"], repo);
  assert.equal(run.status, 2);
  assert.match(run.stderr, /Not a valid object name nosuch/);
});

test("split review --base: a rev with no common history is a usage error", () => {
  const repo = repoWith({ "a.ts": "export const a = 1;\n" });
  git(repo, ["checkout", "-q", "--orphan", "lone"]);
  git(repo, ["commit", "-qm", "lone"]);
  const run = sarhad(["split", "review", "--max-tokens", "500", "--base", "main"], repo);
  assert.equal(run.status, 2);
  assert.equal(run.stderr, "sarhad: --base main shares no history with HEAD\n");
});

test("split implement: with no --path and no files, nothing to split names no files, not --path", () => {
  const repo = repoWith({ "empty.txt": "" });
  assert.equal(sarhad(["split", "implement", "--max-tokens", "500"], repo).stdout, "result: nothing to split (no files selected)\n");
});

test("split --help: implement covers untracked files too", () => {
  assert.match(HELP, /implement {2}tracked and untracked files/);
});

interface PlanOptions {
  args: string[]; // split implement's options, besides --out and --json
}

/** Plans an implementation into chunks, copies their scopes into .scopes/, checks them and starts; returns the report. */
function planned(repo: string, options: PlanOptions): JsonReport {
  const out = mkdtempSync(join(tmpdir(), "sarhad-split-out-"));
  const result = report(sarhad(["split", "implement", ...options.args, "--out", out, "--json"], repo));
  mkdirSync(join(repo, ".scopes"));
  for (const name of readdirSync(out).filter((file) => file.endsWith(".yaml"))) cpSync(join(out, name), join(repo, ".scopes", `agent-${name}`));
  const scopes = sarhad(["scopes", "--json"], repo);
  assert.equal(JSON.parse(scopes.stdout).findings.filter((finding: { level: string }) => finding.level === "ERROR").length, 0, scopes.stdout);
  assert.equal(sarhad(["start"], repo).status, 0);
  return result;
}

/** The agents `check` gives each changed entity, as `file::path`. */
function checked(repo: string): Record<string, string[]> {
  const run = sarhad(["check", "--json"], repo);
  const rows: { file: string; path: string; agents: string[] }[] = JSON.parse(run.stdout).changes;
  return Object.fromEntries(rows.map((row) => [`${row.file}::${row.path}`, row.agents]));
}

interface LineOptions {
  file: string;
  line: number;
}

/** The agent (chunk scope file) whose chunk shows this file line. */
function holderOf(result: JsonReport, options: LineOptions): string {
  function shows(unit: JsonUnit): boolean {
    return unit.file === options.file && unit.lines !== undefined && unit.lines[0] <= options.line && options.line <= unit.lines[1];
  }
  const chunk = result.chunks.find((each) => each.units.some(shows));
  assert.ok(chunk, `no chunk shows ${options.file}:${options.line}`);
  const id = String(chunk.id).padStart(2, "0");
  return `agent-chunk-${id}`;
}

test("split implement: an entity after a long header is edited by the chunk that shows it", () => {
  const header = Array.from({ length: 14 }, (_, index) => `// License line ${index}: permission is hereby granted, free of charge, to any person.\n`).join("");
  const body = Array.from({ length: 6 }, (_, index) => `  total += ${index} * 2; // step ${index}\n`).join("");
  const repo = repoWith({ "calc.ts": `${header}\nexport function calc(): number {\n  let total = 0;\n${body}  return total;\n}\n` });
  const result = planned(repo, { args: ["--max-tokens", "400"] });
  const calcLine = 16;
  const holder = holderOf(result, { file: "calc.ts", line: calcLine + 4 });
  assert.notEqual(holder, holderOf(result, { file: "calc.ts", line: 1 }), "the header and calc land in different chunks");
  write(repo, { "calc.ts": readFileSync(join(repo, "calc.ts"), "utf8").replace("3 * 2", "3 * 4") });
  assert.deepEqual(checked(repo), { "calc.ts::calc": [holder] });
});

test("split implement: two declarations on one line after a long header are edited by the chunk that shows that line", () => {
  const header = Array.from({ length: 14 }, (_, index) => `// License line ${index}: permission is hereby granted, free of charge, to any person.\n`).join("");
  const repo = repoWith({ "consts.ts": `${header}\nexport const a = 1, b = 2;\n` });
  const result = planned(repo, { args: ["--max-tokens", "400"] });
  const declarationLine = 14 + 2; // 14 header lines, a blank line, then the declarations
  const holder = holderOf(result, { file: "consts.ts", line: declarationLine });
  assert.notEqual(holder, holderOf(result, { file: "consts.ts", line: 1 }), "the header and the declarations land in different chunks");
  write(repo, { "consts.ts": readFileSync(join(repo, "consts.ts"), "utf8").replace("b = 2", "b = 3") });
  assert.deepEqual(checked(repo)["consts.ts::b"], [holder]);
});

test("split implement --path: a file with no entities spread over chunks is edited by the chunk with its first lines", () => {
  const notes = Array.from({ length: 40 }, (_, index) => `Line ${index} of the notes, with several words to cost tokens.\n`).join("");
  const repo = repoWith({ "NOTES.md": notes });
  const result = planned(repo, { args: ["--max-tokens", "300", "--path", "**"] });
  assert.ok(result.chunks.length > 1);
  write(repo, { "NOTES.md": notes.replace("Line 0 of", "LINE ZERO of") });
  assert.deepEqual(checked(repo), { "NOTES.md::<file>": [holderOf(result, { file: "NOTES.md", line: 1 })] });
});

test("split implement --path: a submodule and symlinks are skipped, not read", () => {
  const repo = repoWith({ "src/a.ts": "export const a = 1;\n" });
  symlinkSync("src", join(repo, "linkdir"));
  symlinkSync("src/a.ts", join(repo, "link.ts"));
  mkdirSync(join(repo, "vendor/sub"), { recursive: true });
  git(repo, ["update-index", "--add", "--cacheinfo", `160000,${git(repo, ["rev-parse", "HEAD"])},vendor/sub`]);
  git(repo, ["add", "-A"]);
  git(repo, ["commit", "-qm", "links"]);
  const result = report(sarhad(["split", "implement", "--max-tokens", "2000", "--path", "**", "--json"], repo));
  assert.deepEqual(result.chunks.flatMap((chunk) => chunk.units.map((unit) => unit.file)), ["src/a.ts"]);
});

test("split review: a suppression comment alone is high", () => {
  const repo = repoWith({ "a.ts": "export function f(): number {\n  return 1;\n}\n" });
  write(repo, { "a.ts": "export function f(): number {\n  // @ts-ignore\n  return 1;\n}\n" });
  const result = report(sarhad(["split", "review", "--max-tokens", "500", "--json"], repo));
  assert.deepEqual(result.chunks.map((chunk) => chunk.units.map((unit) => [unit.tier, unit.why])), [[["high", "f: new suppression"]]]);
});

test("split review: a deletion-only hunk is not named by the entity above the gap", () => {
  const filler = Array.from({ length: 12 }, (_, index) => `// note ${index}`).join("\n");
  const repo = repoWith({ "a.ts": `export function a(): number {\n  return 1;\n}\n${filler}\n// stale\n// stale\n` });
  write(repo, { "a.ts": `export function a(): number {\n  return 2;\n}\n${filler}\n` });
  const units = report(sarhad(["split", "review", "--max-tokens", "2000", "--json"], repo)).chunks.flatMap((chunk) => chunk.units);
  assert.equal(units.length, 2);
  assert.deepEqual(units.map((unit) => unit.entities), [["a"], []]);
});

test("split review: trailing blank context lines stay in the hunk, and diff.noprefix or diff.mnemonicPrefix change no path", () => {
  const repo = repoWith({ "a/m.ts": "export function f(): number {\n  return 1;\n}\n", "x.ts": "export const a = 1;\nexport const b = 2;\n\n\n\n" });
  write(repo, { "a/m.ts": "export function f(): number {\n  return 2;\n}\n", "x.ts": "export const a = 1;\nexport const b = 22;\n\n\n\n" });
  const plain = report(sarhad(["split", "review", ".", "--max-tokens", "4000", "--json"], repo));
  const units: string[] = [];
  for (const chunk of plain.chunks) {
    for (const unit of chunk.units) {
      const lines = unit.lines?.join("-");
      const entities = unit.entities.join(",");
      units.push(`${unit.file}:${lines}:${entities}`);
    }
  }
  assert.deepEqual(units.sort(), ["a/m.ts:1-3:f", "x.ts:1-5:b"]);
  for (const setting of ["diff.noprefix=true", "diff.mnemonicPrefix=true"]) {
    git(repo, ["config", ...setting.split("=")]);
    assert.deepEqual(report(sarhad(["split", "review", ".", "--max-tokens", "4000", "--json"], repo)).chunks, plain.chunks, setting);
    git(repo, ["config", "--unset", setting.split("=")[0]]);
  }
});

test("split review: a changed file whose name ends in a space keeps the name", () => {
  const repo = repoWith({ "a.ts": "export const a = 1;\n", "z.ts ": "export const z = 1;\n" });
  write(repo, { "a.ts": "export const a = 2;\n", "z.ts ": "export const z = 2;\n" });
  const files = report(sarhad(["split", "review", ".", "--max-tokens", "4000", "--json"], repo)).chunks.flatMap((chunk) => chunk.units.map((unit) => unit.file));
  assert.deepEqual(files.sort(), ["a.ts", "z.ts "]);
});

test("split --out: each chunk file is as many tokens as its title says", () => {
  const rows = Array.from({ length: 75 }, () => "foo(1, 2); // ab").join("\n");
  const backticks = "`".repeat(40);
  const repo = repoWith({ "a.ts": `export const fence = '${backticks}';\n${rows}\n` });
  const out = mkdtempSync(join(tmpdir(), "sarhad-split-out-"));
  const result = report(sarhad(["split", "implement", "--max-tokens", "1022", "--out", out, "--json"], repo));
  for (const chunk of result.chunks) {
    const text = readFileSync(chunk.file ?? "", "utf8");
    assert.equal(estimateTokens(text), chunk.tokens, chunk.file);
    assert.match(text, new RegExp(`^# Chunk ${chunk.id} of \\d+, ~${chunk.tokens} tokens\\n`));
  }
});

test("split review --tiers: a long note on one tier does not shrink the other tiers' chunks", () => {
  const note = Array.from({ length: 300 }, () => "word").join(" ");
  const repo = repoWith({ "src/util.ts": "export function add(a: number, b: number): number {\n  return a + b;\n}\n" });
  write(repo, {
    "src/util.ts": "export function add(a: number, b: number): number {\n  // adds two numbers\n  return a + b;\n}\n",
    "tiers.yaml": `high:\n  paths: ["src/auth/**"]\n  note: ${note}\n`,
  });
  const result = report(sarhad(["split", "review", "--max-tokens", "430", "--tiers", "tiers.yaml", "--path", "src/**", "--json"], repo));
  assert.deepEqual(result.chunks.map((chunk) => chunk.units.map((unit) => [unit.file, unit.part])), [[["src/util.ts", undefined]]]);
  assert.deepEqual(result.warnings, []);
});

function reviewed(repo: string): [string[], string | undefined, string | undefined][] {
  const units = report(sarhad(["split", "review", "--max-tokens", "2000", "--json"], repo)).chunks.flatMap((chunk) => chunk.units);
  units.sort((left, right) => (left.lines?.[0] ?? 0) - (right.lines?.[0] ?? 0));
  return units.map((unit) => [unit.entities, unit.tier, unit.why]);
}

test("split review: an entity only a hunk's context lines show does not name or tier it", () => {
  const body = Array.from({ length: 12 }, (_, index) => `  const v${index} = ${index};`).join("\n");
  const repo = repoWith({ "x.ts": `export function a(x: number) {\n${body}\n  return x;\n}\nfunction b() {\n  return 1;\n}\n` });
  write(repo, { "x.ts": `export function a(x: string) {\n${body}\n  return x;\n}\nfunction b() {\n  return 2;\n}\n` });
  assert.deepEqual(reviewed(repo), [[["a"], "high", "a: exported, declaration changed"], [["b"], "mid", "code changed"]]);
});

test("split review: a hunk in the body of a function whose declaration also changed is not high", () => {
  const body = Array.from({ length: 10 }, (_, index) => `  const v${index} = a + ${index};`).join("\n");
  const repo = repoWith({ "f.ts": `export function f(a: number): number {\n${body}\n  return a;\n}\n` });
  const edited = body.replace("a + 9", "a * 9");
  write(repo, { "f.ts": `export function f(a: number, b: number): number {\n${edited}\n  return a;\n}\n` });
  assert.deepEqual(reviewed(repo), [[["f"], "high", "f: exported, declaration changed"], [["f"], "mid", "code changed"]]);
});

test("split review: the hunk that removes a moved entity from its old file is named by it and high", () => {
  const repo = repoWith({ "del.ts": "export function gone(a: number) {\n  return a * 7;\n}\n", "keep.ts": "export function stay() {\n  return 1;\n}\n" });
  git(repo, ["rm", "-q", "del.ts"]);
  write(repo, { "keep.ts": "export function stay() {\n  return 1;\n}\nexport function gone(a: number) {\n  return a * 7;\n}\n" });
  const units = report(sarhad(["split", "review", "--max-tokens", "2000", "--json"], repo)).chunks.flatMap((chunk) => chunk.units);
  assert.deepEqual(units.map((unit) => [unit.file, unit.entities, unit.tier, unit.why]), [
    ["del.ts", ["gone"], "high", "gone: exported, moved"],
    ["keep.ts", ["gone"], "high", "gone: exported, moved"],
  ]);
});

test("split review: removing only the final newline names the entity on the last line", () => {
  const repo = repoWith({ "m.ts": "export function f(): number {\n  return 1;\n}\n\nexport const last = 42;\n" });
  write(repo, { "m.ts": "export function f(): number {\n  return 1;\n}\n\nexport const last = 42;" });
  assert.deepEqual(reviewed(repo), [[["last"], "low", "formatting or comments only"]]);
});
