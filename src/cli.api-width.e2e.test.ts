// A long exported string changed near its start and near its end: the text report stays short, the JSON keeps both sides whole.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";

const CLI = fileURLToPath(new URL("./cli.ts", import.meta.url));
const dirs: string[] = [];
after(() => { for (const dir of dirs) rmSync(dir, { recursive: true, force: true }); });

// 800 numbered words, about 3900 chars: every token unique, so "w5 " and "w795 " each occur once.
const HELP = Array.from({ length: 800 }, (_, index) => `w${index}`).join(" ");

const FILES: Record<string, string> = {
  "tsconfig.json": `{ "compilerOptions": { "strict": true, "target": "es2022", "module": "nodenext", "declaration": true, "skipLibCheck": true }, "include": ["src"] }\n`,
  "src/help.ts": `export const HELP = "${HELP}";\n`,
  ".scopes/a.yaml": "src/help.ts: any\n",
  "README.md": "# notes\n",
};

function cli(args: string[]) {
  return spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", timeout: 60_000 });
}

interface GitOptions { args: string[] }

function git(dir: string, options: GitOptions) {
  const result = spawnSync("git", options.args, { cwd: dir, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
}

/** Creates a committed repo with the base files, runs `sarhad start`, then applies both edits. */
function changedRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), "sarhad-api-width-"));
  dirs.push(dir);
  for (const file of Object.keys(FILES)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), FILES[file]);
  }
  for (const args of [["init", "-q"], ["config", "user.email", "t@x"], ["config", "user.name", "t"], ["add", "-A"], ["commit", "-qm", "base"]]) git(dir, { args });
  assert.equal(cli(["start", dir]).status, 0);
  const file = join(dir, "src/help.ts");
  const text = readFileSync(file, "utf8");
  const edited = text.replace("w5 ", "CHANGEDFIRST ").replace("w795 ", "CHANGEDLAST ");
  assert.notEqual(edited, text);
  writeFileSync(file, edited);
  return dir;
}

test("a long string changed at both ends: the text api line stays short", () => {
  const dir = changedRepo();
  const result = cli(["check", dir]);
  assert.ok(result.status === 0 || result.status === 1, `check exited ${result.status}: ${result.stderr}`);
  const apiLine = result.stdout.split("\n").find((line) => /^\s*api: /.test(line));
  assert.ok(apiLine, `no api: line in:\n${result.stdout}`);
  assert.ok(apiLine.length <= 200, `api line is ${apiLine.length} chars: ${apiLine}`);
});

test("a long string changed at both ends: check --json keeps the full before and after", () => {
  const dir = changedRepo();
  const result = cli(["check", dir, "--json"]);
  assert.ok(result.status === 0 || result.status === 1, `check exited ${result.status}: ${result.stderr}`);
  const report = JSON.parse(result.stdout);
  const entry = report.apiChanges?.find((change: { file: string; path: string }) => change.file === "src/help.ts" && change.path === "HELP");
  const head = result.stdout.slice(0, 500);
  assert.ok(entry, `no apiChanges entry for HELP in ${head}`);
  assert.ok(entry.before.length > 3000, `before is ${entry.before.length} chars`);
  assert.ok(entry.after.length > 3000, `after is ${entry.after.length} chars`);
  assert.ok(entry.before.includes("w5 "), "before lost its first edit site");
  assert.ok(entry.after.includes("CHANGEDFIRST") && entry.after.includes("CHANGEDLAST"), "after lost an edit");
});
