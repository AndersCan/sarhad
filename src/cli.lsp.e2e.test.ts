// A changed exported signature warns about files that name it outside every scope; a TypeScript language server drops files whose mentions all resolve to another declaration.
import { after, test } from "node:test";
import { dirname, join } from "node:path";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";

const CLI = fileURLToPath(new URL("./cli.ts", import.meta.url));
const dirs: string[] = [];
after(() => { for (const dir of dirs) rmSync(dir, { recursive: true, force: true }); });

function cli(args: string[]) {
  return spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", timeout: 60_000 });
}

interface GitOptions { args: string[] }

function git(dir: string, options: GitOptions): void {
  const result = spawnSync("git", options.args, { cwd: dir, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
}

function write(dir: string, files: Record<string, string>): void {
  for (const file of Object.keys(files)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), files[file]);
  }
}

function fixture(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(dir);
  write(dir, {
    "tsconfig.json": `{ "compilerOptions": { "strict": true, "module": "nodenext", "allowImportingTsExtensions": true, "noEmit": true }, "include": ["src"] }\n`,
    "src/a.ts": "export function parse(text: string): number {\n  return text.length;\n}\n",
    "src/b.ts": 'import { parse as p } from "./a.ts";\nexport const n = p("x");\n',
    "src/c.ts": "function parse(): void {}\nparse();\nexport const c = 1;\n",
    "src/d.ts": 'import * as m from "./a.ts";\nexport const v = m["parse"]("x");\n',
    ".scopes/agent1.yaml": "src/a.ts: any\n",
  });
  git(dir, { args: ["init", "-q"] });
  git(dir, { args: ["config", "user.email", "t@x"] });
  git(dir, { args: ["config", "user.name", "t"] });
  git(dir, { args: ["add", "-A"] });
  git(dir, { args: ["commit", "-qm", "base"] });
  const started = cli(["start", dir]);
  assert.equal(started.status, 0, started.stderr || started.stdout);
  return dir;
}

test("a changed signature warns about outside files that use the name; the language server drops c.ts, whose parse is its own, and keeps d.ts, which calls it by a string key", () => {
  const dir = fixture("sarhad-lsp-sig-");
  write(dir, { "src/a.ts": "export function parse(text: string, strict: boolean): number {\n  return strict ? text.length : 0;\n}\n" });
  const checked = cli(["check", dir]);
  const output = checked.stdout + checked.stderr;
  const line = output.split("\n").find((l) => /parse sig changed; mentioned outside every scope in/.test(l));
  assert.ok(line, output);
  assert.ok(line.includes("src/b.ts"), line);
  assert.ok(!line.includes("src/c.ts"), line);
  assert.ok(line.includes("src/d.ts"), line);
});

test("deleting an exported name keeps the plain grep hint: c.ts and b.ts are still named", () => {
  const dir = fixture("sarhad-lsp-del-");
  write(dir, { "src/a.ts": "export const a = 1;\n" });
  const checked = cli(["check", dir]);
  const output = checked.stdout + checked.stderr;
  const line = output.split("\n").find((l) => /parse sig changed; mentioned outside every scope in/.test(l));
  assert.ok(line, output);
  assert.ok(line.includes("src/b.ts"), line);
  assert.ok(line.includes("src/c.ts"), line);
});
