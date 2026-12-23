// `check` warns when a root `.scopes/` file differs from the text recorded at `start`, since check still uses the recorded scopes.
import { after, test } from "node:test";
import { dirname, join } from "node:path";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";

const CLI = fileURLToPath(new URL("./cli.ts", import.meta.url));

const dirs: string[] = [];
after(() => { for (const dir of dirs) rmSync(dir, { recursive: true, force: true }); });

const BASE: Record<string, string> = {
  "tsconfig.json": `{ "compilerOptions": { "strict": true, "target": "es2022", "module": "nodenext", "declaration": true, "skipLibCheck": true }, "include": ["src"] }\n`,
  "src/a.ts": "export const a = 1;\n",
  "src/b.ts": "export const b = 1;\n",
  "README.md": "# notes\n",
};

interface Report { warnings: string[]; changes: unknown[] }
interface GitOptions { args: string[] }
interface TextResult { status: number; stdout: string }

/** Runs the CLI with the given arguments and returns its status and stdout. */
function cli(args: string[]) {
  return spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", timeout: 60_000 });
}

/** Runs a git command in the repo and fails the test if it does not succeed. */
function git(dir: string, options: GitOptions): void {
  const result = spawnSync("git", options.args, { cwd: dir, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
}

/** A committed repo with the base files and the given files. Not yet started. */
function init(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "sarhad-stale-scopes-"));
  dirs.push(dir);
  write(dir, { ...BASE, ...files });
  for (const args of [["init", "-q"], ["config", "user.email", "t@x"], ["config", "user.name", "t"], ["add", "-A"], ["commit", "-qm", "base"]]) git(dir, { args });
  return dir;
}

/** Base repo started once, so check has recorded scopes. */
function started(files: Record<string, string>): string {
  const dir = init(files);
  assert.equal(cli(["start", dir]).status, 0);
  return dir;
}

/** Writes the given files under the repo, creating directories as needed. */
function write(dir: string, files: Record<string, string>): void {
  for (const file of Object.keys(files)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), files[file]);
  }
}

/** Runs text-mode check and asserts it exits 0 or 1, the only statuses check uses for a judged repo. */
function checkText(dir: string): TextResult {
  const result = cli(["check", dir]);
  assert.ok(result.status === 0 || result.status === 1, `check exited ${result.status}: ${result.stderr}`);
  return { status: result.status ?? -1, stdout: result.stdout };
}

/** Runs check --json and returns the parsed report, asserting the status is 0 or 1. */
function checkJson(dir: string): Report {
  const result = cli(["check", dir, "--json"]);
  assert.ok(result.status === 0 || result.status === 1, `check exited ${result.status}: ${result.stderr}`);
  return JSON.parse(result.stdout);
}

const STALE_LINE = /^WARN \.scopes\/a\.yaml changed since start; check still uses the recorded scopes: run 'sarhad start --replan [^']+' to use it$/m;

test("a scope file edited after start is named in a WARN on check, with the replan hint", () => {
  const dir = started({ ".scopes/a.yaml": "src/a.ts: any\n" });
  write(dir, { ".scopes/a.yaml": "src/a.ts: any\ndocs/**: any\n" });
  const checked = checkText(dir);
  assert.match(checked.stdout, STALE_LINE);
});

test("the stale-scope WARN is carried in check --json warnings", () => {
  const dir = started({ ".scopes/a.yaml": "src/a.ts: any\n" });
  write(dir, { ".scopes/a.yaml": "src/a.ts: any\ndocs/**: any\n" });
  const report = checkJson(dir);
  assert.ok(report.warnings.some((warning) => /^\.scopes\/a\.yaml changed since start; check still uses the recorded scopes: run 'sarhad start --replan [^']+' to use it$/.test(warning)), JSON.stringify(report.warnings));
});

test("a scope file added after start and not recorded is named in a WARN on check", () => {
  const dir = started({ ".scopes/a.yaml": "src/a.ts: any\n" });
  write(dir, { ".scopes/b.yaml": "src/b.ts: any\n" });
  const checked = checkText(dir);
  assert.match(checked.stdout, /^WARN \.scopes\/b\.yaml changed since start; check still uses the recorded scopes: run 'sarhad start --replan [^']+' to use it$/m);
});

test("a scope file unchanged since start gives no stale-scope WARN on check", () => {
  const dir = started({ ".scopes/a.yaml": "src/a.ts: any\n" });
  const checked = checkText(dir);
  assert.doesNotMatch(checked.stdout, /changed since start/);
});

test("with .scopes removed after start, check gives no stale-scope WARN", () => {
  const dir = started({ ".scopes/a.yaml": "src/a.ts: any\n" });
  rmSync(join(dir, ".scopes"), { recursive: true, force: true });
  const checked = checkText(dir);
  assert.doesNotMatch(checked.stdout, /changed since start/);
});

/**
 * HEAD moved past the base (an agent committed): the hinted plain `start --replan` records a new base at HEAD, so the
 * committed change drops out of check. The plan hint names `--keep-base --replan` in this case; the stale-scope hint must too.
 */
test("following the stale-scope hint after HEAD moved past the base keeps the agent's committed change in check", () => {
  const dir = started({ ".scopes/a.yaml": "src/a.ts: any\n" });
  write(dir, { "src/a.ts": "export const a = 2;\n" });
  git(dir, { args: ["commit", "-qam", "agent"] });
  assert.equal(checkJson(dir).changes.length, 1);
  write(dir, { ".scopes/a.yaml": "src/a.ts: any\nsrc/b.ts: any\n" });
  const warning = checkJson(dir).warnings.find((line) => line.includes("changed since start"));
  assert.ok(warning, "no stale-scope warning");
  const hintMatch = /run 'sarhad (start [^']+)' to use it$/.exec(warning);
  assert.ok(hintMatch, "no replan hint in the warning");
  const hinted = hintMatch[1].split(" ");
  const hintedText = hinted.join(" ");
  assert.equal(cli(hinted).status, 0);
  assert.equal(checkJson(dir).changes.length, 1, `after '${hintedText}' check no longer reports the committed change`);
});

/**
 * A rename with the same text changes no agent and no claim (sarhad#332, sameAgentTexts): check judges exactly as a
 * replan would leave it, so it must not be reported as changed since start.
 */
test("a scope file renamed a.yaml -> a.yml with the same text gives no stale-scope WARN on check", () => {
  const dir = started({ ".scopes/a.yaml": "src/a.ts: any\n" });
  rmSync(join(dir, ".scopes/a.yaml"));
  write(dir, { ".scopes/a.yml": "src/a.ts: any\n" });
  const report = checkJson(dir);
  assert.deepEqual(report.warnings.filter((line) => line.includes("changed since start")), []);
});

/**
 * A rename with the same text is no change, even when another scope file is edited in the same check: the renamed file
 * is not named, the edited one is.
 */
test("a scope file renamed a.yaml -> a.yml with the same text gives no WARN for it, when another scope file is edited", () => {
  const dir = started({ ".scopes/a.yaml": "src/a.ts: any\n", ".scopes/b.yaml": "src/b.ts: any\n" });
  rmSync(join(dir, ".scopes/a.yaml"));
  write(dir, { ".scopes/a.yml": "src/a.ts: any\n", ".scopes/b.yaml": "src/b.ts: any\ndocs/**: any\n" });
  const checked = checkText(dir);
  assert.doesNotMatch(checked.stdout, /\.scopes\/a\.yml changed since start/);
  assert.match(checked.stdout, /^WARN \.scopes\/b\.yaml changed since start/m);
});

/** A root scope file deleted after start is named in a WARN on check, as a changed one is (sarhad#403). */
test("a scope file deleted after start is named in a WARN on check, with the replan hint", () => {
  const dir = started({ ".scopes/a.yaml": "src/a.ts: any\n", ".scopes/b.yaml": "src/b.ts: any\n" });
  rmSync(join(dir, ".scopes/b.yaml"));
  const checked = checkText(dir);
  assert.match(checked.stdout, /^WARN \.scopes\/b\.yaml changed since start; check still uses the recorded scopes: run 'sarhad start --replan [^']+' to use it$/m);
  assert.doesNotMatch(checked.stdout, /\.scopes\/a\.yaml changed since start/);
});

test("sarhad#417: a.yaml and a.yml both present names the duplicate on check, not a replan that would refuse", () => {
  const dir = started({ ".scopes/a.yaml": "src/a.ts: any\n" });
  write(dir, { ".scopes/a.yml": "src/b.ts: any\n" });
  const checked = checkText(dir);
  assert.match(checked.stdout, /^WARN \.scopes\/a\.yaml and \.scopes\/a\.yml both name agent a; keep one file per agent$/m);
  assert.doesNotMatch(checked.stdout, /--replan/);
});

test("sarhad#417: a duplicate on check does not hide another agent's changed-since-start WARN", () => {
  const dir = started({ ".scopes/a.yaml": "src/a.ts: any\n", ".scopes/b.yaml": "src/b.ts: any\n" });
  write(dir, { ".scopes/a.yml": "src/a.ts: any\n", ".scopes/b.yaml": "src/b.ts: any\ndocs/**: any\n" });
  const checked = checkText(dir);
  assert.match(checked.stdout, /^WARN \.scopes\/a\.yaml and \.scopes\/a\.yml both name agent a; keep one file per agent$/m);
  assert.match(checked.stdout, /^WARN \.scopes\/b\.yaml changed since start/m);
});

test("while two files name one agent, another agent's WARN names fixing them before the replan, which then works", () => {
  const dir = started({ ".scopes/a.yaml": "src/a.ts: any\n", ".scopes/b.yaml": "src/b.ts: any\n" });
  write(dir, { ".scopes/a.yml": "src/a.ts: any\n" });
  rmSync(join(dir, ".scopes/b.yaml"));
  assert.match(checkText(dir).stdout, /^WARN \.scopes\/b\.yaml changed since start; .*: fix the scope files above, then run 'sarhad start --replan /m);
  rmSync(join(dir, ".scopes/a.yml"));
  assert.equal(cli(["start", "--replan", dir]).status, 0);
});

test("while two files name one agent, no plan hint names a replan", () => {
  const dir = started({ ".scopes/a.yaml": "src/a.ts: any\n", ".scopes/b.yaml": "src/b.ts: {edit: [c]}\n" });
  write(dir, { ".scopes/a.yml": "src/a.ts: any\n", "src/b.ts": "export const b = 2;\n" });
  const { stdout } = checkText(dir);
  assert.match(stdout, /CREEP/);
  assert.doesNotMatch(stdout, /plan hint/);
});

test("the last scope file deleted after start is named in a WARN on check", () => {
  const dir = started({ ".scopes/a.yaml": "src/a.ts: any\n" });
  rmSync(join(dir, ".scopes/a.yaml"));
  assert.match(checkText(dir).stdout, /^WARN \.scopes\/a\.yaml changed since start; .*: write the new plan's scope files, then run 'sarhad start --replan /m);
});

test("a deleted scope file is named on check although another one cannot be read", () => {
  const dir = started({ ".scopes/a.yaml": "src/a.ts: any\n", ".scopes/b.yaml": "src/b.ts: any\n" });
  rmSync(join(dir, ".scopes/a.yaml"));
  rmSync(join(dir, ".scopes/b.yaml"));
  symlinkSync("missing.yaml", join(dir, ".scopes/b.yaml"));
  const { stdout } = checkText(dir);
  assert.match(stdout, /^WARN \.scopes\/b\.yaml cannot be read; fix or delete it$/m);
  assert.match(stdout, /^WARN \.scopes\/a\.yaml changed since start/m);
  assert.doesNotMatch(stdout, /\.scopes\/b\.yaml changed since start/);
});

test("a scope file that no longer parses is named with its error before the replan hint", () => {
  const dir = started({ ".scopes/a.yaml": "src/a.ts: any\n" });
  write(dir, { ".scopes/a.yaml": "src/a.ts: [\n" });
  const { stdout } = checkText(dir);
  assert.match(stdout, /^WARN \.scopes\/a\.yaml: Flow sequence .*\nWARN \.scopes\/a\.yaml changed since start; .*: fix the scope files above, then run 'sarhad start --replan /m);
});
