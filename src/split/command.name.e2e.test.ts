import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { tmpdir } from "node:os";

const CLI = fileURLToPath(new URL("../cli.ts", import.meta.url));

interface SarhadOptions {
  args: string[];
}

function sarhad(cwd: string, options: SarhadOptions) {
  return spawnSync(process.execPath, [CLI, ...options.args], { encoding: "utf8", cwd, timeout: 60_000 });
}

interface GitOptions {
  args: string[];
}

function git(cwd: string, options: GitOptions) {
  const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
  const run = spawnSync("git", options.args, { cwd, encoding: "utf8", timeout: 60_000, env });
  return run.stdout.trim();
}

function repoWith(files: Record<string, string>): string {
  const repo = mkdtempSync(join(tmpdir(), "sarhad-name-"));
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

interface SplitReport {
  chunks: { units: { file: string }[] }[];
}

/** The plan repository: a symbol f in src/a.ts, two callers of it, and a file to implement. */
const PLAN_FILES: Record<string, string> = {
  "src/a.ts": "export function f(): number {\n  return 1;\n}\n",
  "src/b.ts": 'import { f } from "./a.ts";\n\nexport function useB(): number {\n  return f();\n}\n',
  "src/c.ts": 'import { f } from "./a.ts";\n\nexport function useC(): number {\n  return f() + 1;\n}\n',
  "src/new.ts": "export function one(): number {\n  return 1;\n}\n\nexport function two(): number {\n  return 2;\n}\n",
  "tsconfig.json":
    '{\n  "compilerOptions": { "strict": true, "noEmit": true, "module": "esnext", "moduleResolution": "bundler", "allowImportingTsExtensions": true },\n  "include": ["src"]\n}\n',
};

function outDir(): string {
  return mkdtempSync(join(tmpdir(), "sarhad-name-out-"));
}

/** The names of the files in a folder, sorted. */
function filesIn(dir: string): string[] {
  return readdirSync(dir).sort();
}

/** The yaml files in a folder, sorted. */
function yamlsIn(dir: string): string[] {
  return filesIn(dir).filter((name) => name.endsWith(".yaml"));
}

/** The arguments that give --name a value; a value starting with a dash needs the = form. */
function nameArgs(prefix: string): string[] {
  return prefix.startsWith("-") ? [`--name=${prefix}`] : ["--name", prefix];
}

interface ScopesWithOptions {
  out: string;
  keep: (name: string) => boolean;
}

/** Copies the yaml files of out that keep accepts into a fresh .scopes folder of the repo. */
function scopesWith(repo: string, options: ScopesWithOptions): string {
  const scopes = join(repo, ".scopes");
  rmSync(scopes, { recursive: true, force: true });
  mkdirSync(scopes);
  for (const name of yamlsIn(options.out).filter(options.keep)) copyFileSync(join(options.out, name), join(scopes, name));
  return scopes;
}

test("name: implement --name impl writes impl-NN.md and impl-NN.yaml and no chunk files", () => {
  const repo = repoWith(PLAN_FILES);
  const out = outDir();
  const run = sarhad(repo, { args: ["split", "implement", "--max-tokens", "2000", "--out", out, "--name", "impl"] });
  assert.equal(run.status, 0, run.stderr);
  const files = filesIn(out);
  assert.ok(files.includes("impl-01.md"), files.join(" "));
  assert.ok(files.includes("impl-01.yaml"), files.join(" "));
  assert.deepEqual(
    files.filter((name) => name.startsWith("chunk-")),
    [],
    "no chunk files are written",
  );
});

test("name: a run under another prefix keeps the files of this one; a rerun removes only its own stale files", () => {
  const repo = repoWith(PLAN_FILES);
  const out = outDir();
  const impl = sarhad(repo, { args: ["split", "implement", "--max-tokens", "2000", "--out", out, "--name", "impl"] });
  assert.equal(impl.status, 0, impl.stderr);

  const calls = sarhad(repo, { args: ["split", "callers", "--symbol", "src/a.ts::f", "--max-tokens", "2000", "--out", out, "--name", "calls"] });
  assert.equal(calls.status, 0, calls.stderr);
  const afterCalls = filesIn(out);
  assert.ok(afterCalls.includes("impl-01.md"), "the impl-01.md of the first run is left in place");
  assert.ok(afterCalls.includes("impl-01.yaml"), "the impl-01.yaml of the first run is left in place");
  assert.ok(afterCalls.includes("calls-01.md"), afterCalls.join(" "));
  assert.ok(afterCalls.includes("calls-01.yaml"), afterCalls.join(" "));

  writeFileSync(join(out, "impl-07.md"), "# stale\n");
  writeFileSync(join(out, "notes.md"), "# my notes\n");
  const rerun = sarhad(repo, { args: ["split", "implement", "--max-tokens", "2000", "--out", out, "--name", "impl"] });
  assert.equal(rerun.status, 0, rerun.stderr);
  const after = filesIn(out);
  assert.equal(after.includes("impl-07.md"), false, "a stale impl-NN file of the same prefix is removed");
  assert.ok(after.includes("calls-01.md"), "a file of another prefix is kept");
  assert.ok(after.includes("notes.md"), "an unrelated file is kept");
});

test("name: without --name the chunk files are chunk-NN as before", () => {
  const repo = repoWith(PLAN_FILES);
  const out = outDir();
  const run = sarhad(repo, { args: ["split", "implement", "--max-tokens", "2000", "--out", out] });
  assert.equal(run.status, 0, run.stderr);
  const files = filesIn(out);
  assert.ok(files.includes("chunk-01.md"), files.join(" "));
  assert.ok(files.includes("chunk-01.yaml"), files.join(" "));
});

test("name: --name without --out is a usage error", () => {
  const repo = repoWith(PLAN_FILES);
  const run = sarhad(repo, { args: ["split", "implement", "--max-tokens", "2000", "--name", "impl"] });
  assert.equal(run.status, 2, run.stderr);
  assert.match(run.stderr, /--name is for --out/);
});

test("name: a bad prefix is a usage error that names the prefix, and writes nothing", () => {
  const repo = repoWith(PLAN_FILES);
  const out = outDir();
  const bad = ["a/b", ".hidden", "a..b", "a.", "-x", "a b", "a.b.c.d.e.f.g.h.i.j.k"];
  for (const prefix of bad) {
    const run = sarhad(repo, { args: ["split", "implement", "--max-tokens", "2000", "--out", out, ...nameArgs(prefix)] });
    assert.equal(run.status, 2, `${prefix}: ${run.stderr}`);
    assert.ok(run.stderr.includes(`--name "${prefix}"`), `${prefix}: ${run.stderr}`);
  }
  assert.deepEqual(filesIn(out), [], "no file is written");
});

test("name: a dotted prefix works and names the files with it", () => {
  const repo = repoWith(PLAN_FILES);
  const out = outDir();
  const run = sarhad(repo, { args: ["split", "implement", "--max-tokens", "2000", "--out", out, "--name", "impl.calls"] });
  assert.equal(run.status, 0, run.stderr);
  const files = filesIn(out);
  assert.ok(files.includes("impl.calls-01.md"), files.join(" "));
  assert.ok(files.includes("impl.calls-01.yaml"), files.join(" "));
});

test("name: split review --name rev writes rev-01.md", () => {
  const repo = repoWith({ "f.ts": "export function f() {\n  return 1;\n}\n" });
  write(repo, { "f.ts": "export function f() {\n  return 2;\n}\n" });
  const out = outDir();
  const run = sarhad(repo, { args: ["split", "review", "--max-tokens", "500", "--out", out, "--name", "rev"] });
  assert.equal(run.status, 0, run.stderr);
  assert.ok(filesIn(out).includes("rev-01.md"), filesIn(out).join(" "));
});

test("name: an --out inside the repo does not split the first run's a-NN files", () => {
  const repo = repoWith(PLAN_FILES);
  const out = join(repo, "out");
  const first = sarhad(repo, { args: ["split", "implement", "--max-tokens", "2000", "--out", out, "--name", "a"] });
  assert.equal(first.status, 0, first.stderr);
  assert.ok(filesIn(out).includes("a-01.md"), filesIn(out).join(" "));
  assert.ok(filesIn(out).includes("a-01.yaml"), filesIn(out).join(" "));

  const second = sarhad(repo, { args: ["split", "implement", "--max-tokens", "2000", "--json", "--out", out, "--name", "b"] });
  assert.equal(second.status, 0, second.stderr);
  const report: SplitReport = JSON.parse(second.stdout);
  const units = report.chunks.flatMap((chunk) => chunk.units.map((unit) => unit.file));
  for (const name of ["a-01.md", "a-01.yaml"]) {
    assert.equal(
      units.some((file) => file === name || file.endsWith(`/${name}`)),
      false,
      `${name} is not a unit of the second run`,
    );
  }
});

test("name: planner flow: impl and calls chunks from two prefixes start in one .scopes, then conflicts are reported", () => {
  const repo = repoWith(PLAN_FILES);
  const out = outDir();
  const implement = sarhad(repo, { args: ["split", "implement", "--path", "src/new.ts", "--max-tokens", "2000", "--name", "impl", "--out", out] });
  assert.equal(implement.status, 0, implement.stderr);
  const callers = sarhad(repo, { args: ["split", "callers", "--symbol", "src/a.ts::f", "--max-tokens", "2000", "--name", "calls", "--out", out] });
  assert.equal(callers.status, 0, callers.stderr);

  scopesWith(repo, { out, keep: () => true });
  const check = sarhad(repo, { args: ["scopes", repo] });
  assert.equal(check.status, 0, check.stdout + check.stderr);
  assert.doesNotMatch(check.stdout, /ERROR/);

  scopesWith(repo, { out, keep: (name) => name.startsWith("impl-") });
  const first = sarhad(repo, { args: ["start", repo] });
  assert.equal(first.status, 0, first.stdout + first.stderr);

  scopesWith(repo, { out, keep: (name) => name.startsWith("impl-") || name.startsWith("calls-") });
  const second = sarhad(repo, { args: ["start", repo] });
  assert.equal(second.status, 0, second.stdout + second.stderr);
  assert.match(second.stdout, /scopes added to base [0-9a-f]{12}: calls-01/);
});

test("name: a second agent editing the same entity as a chunk is reported as one ERROR line", () => {
  const repo = repoWith(PLAN_FILES);
  const out = outDir();
  const callers = sarhad(repo, { args: ["split", "callers", "--symbol", "src/a.ts::f", "--max-tokens", "2000", "--name", "calls", "--out", out] });
  assert.equal(callers.status, 0, callers.stderr);

  const scopes = scopesWith(repo, { out, keep: (name) => name.startsWith("calls-") });
  writeFileSync(join(scopes, "fixer.yaml"), "src/b.ts:\n  edit: [useB]\n");
  const check = sarhad(repo, { args: ["scopes", repo] });
  assert.equal(check.status, 1, check.stdout + check.stderr);
  const line = check.stdout.split("\n").find((text) => text.startsWith("ERROR src/b.ts:"));
  assert.ok(line, check.stdout);
  assert.match(line, /calls-01/);
  assert.match(line, /fixer/);
  assert.match(line, /both edit useB/);
});
