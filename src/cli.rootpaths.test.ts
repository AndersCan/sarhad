// `check --json` run from a subdirectory: plugin paths must come out repo-root relative, once.
import { after, test } from "node:test";
import { dirname, join } from "node:path";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";

const CLI = fileURLToPath(new URL("./cli.ts", import.meta.url));

type Json = { apiChanges: { file: string; path: string; before?: string; after?: string }[]; newErrors: { file: string; code: string }[]; exit: number };

const dirs: string[] = [];
after(() => { for (const dir of dirs) rmSync(dir, { recursive: true, force: true }); });

const TSCONFIG = `{ "compilerOptions": { "strict": true, "target": "es2022", "module": "nodenext", "declaration": true, "skipLibCheck": true }, "include": ["src"] }\n`;
const SUB_A = "export function foo(n: number): number {\n  return n + 1;\n}\n";

/** Runs the CLI with args; output stays in memory so nothing lands in the repo. */
function cli(args: string[]) {
  return spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", timeout: 60_000 });
}

/** Writes files relative to dir, creating directories. */
function write(dir: string, files: Record<string, string>): void {
  for (const file of Object.keys(files)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), files[file]);
  }
}

/** A git repo in a temp dir with one commit holding `files`. */
function repoWith(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "sarhad-rootpaths-"));
  dirs.push(dir);
  write(dir, files);
  for (const args of [["init", "-q"], ["config", "user.email", "t@x"], ["config", "user.name", "t"], ["add", "-A"], ["commit", "-qm", "base"]]) {
    const result = spawnSync("git", args, { cwd: dir, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
  }
  return dir;
}

function isJson(x: unknown): x is Json {
  return typeof x === "object" && x !== null && "apiChanges" in x && "newErrors" in x;
}
function parseReport(text: string): Json {
  const parsed: unknown = JSON.parse(text);
  assert.ok(isJson(parsed), text);
  return parsed;
}

test("sarhad#46: a compiler error in a file outside the subdirectory is listed under its repo-root path", () => {
  // The config reaches ../../common, so its error is outside pkg/app but inside the repo.
  const dir = repoWith({
    "common/x.ts": "export function num(): number {\n  return 1;\n}\n",
    "pkg/app/tsconfig.json": `{ "compilerOptions": { "strict": true, "target": "es2022", "module": "nodenext", "rootDir": "../..", "declaration": true, "skipLibCheck": true }, "include": ["src", "../../common"] }\n`,
    "pkg/app/src/a.ts": SUB_A,
  });
  const sub = join(dir, "pkg", "app");
  assert.equal(cli(["start", sub]).status, 0);
  write(dir, { "common/x.ts": "export function num(): number {\n  return \"x\";\n}\n" });
  const result = cli(["check", sub, "--json"]);
  assert.doesNotMatch(result.stderr, /ENOENT/);
  assert.ok(result.status === 0 || result.status === 1, `check exited ${result.status}: ${result.stderr}`);
  const report = parseReport(result.stdout);
  assert.ok(report.newErrors.some((e) => e.file === "common/x.ts"), `newErrors: ${JSON.stringify(report.newErrors)}`);
  assert.ok(!report.newErrors.some((e) => e.file.includes("..")), `newErrors: ${JSON.stringify(report.newErrors)}`);
});

const SUB_A_STRING = "export function foo(n: number): string {\n  return \"x\";\n}\n";

test("sarhad#66: a base cached by a root start gives the same API changes from the subdirectory as from the root", () => {
  const dir = repoWith({ "tsconfig.json": TSCONFIG.replace(`["src"]`, `["pkg/app/src"]`), "pkg/app/tsconfig.json": TSCONFIG, "pkg/app/src/a.ts": SUB_A });
  assert.equal(cli(["start", dir]).status, 0);
  write(dir, { "pkg/app/src/a.ts": SUB_A_STRING });
  const fromRoot = parseReport(cli(["check", dir, "--json"]).stdout);
  const fromSub = parseReport(cli(["check", join(dir, "pkg", "app"), "--json"]).stdout);
  assert.equal(fromRoot.apiChanges.length, 1, `root apiChanges: ${JSON.stringify(fromRoot.apiChanges)}`);
  assert.equal(fromRoot.apiChanges[0].file, "pkg/app/src/a.ts");
  assert.deepEqual(fromSub.apiChanges, fromRoot.apiChanges);
});

test("sarhad#66: a base cached by a subdirectory start gives repo-root paths to a root check", () => {
  const dir = repoWith({ "tsconfig.json": TSCONFIG.replace(`["src"]`, `["pkg/app/src"]`), "pkg/app/tsconfig.json": TSCONFIG, "pkg/app/src/a.ts": SUB_A });
  assert.equal(cli(["start", join(dir, "pkg", "app")]).status, 0);
  write(dir, { "pkg/app/src/a.ts": SUB_A_STRING });
  const fromRoot = parseReport(cli(["check", dir, "--json"]).stdout);
  assert.deepEqual(fromRoot.apiChanges.map((change) => change.file), ["pkg/app/src/a.ts"]);
});
