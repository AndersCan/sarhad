// split callers through the CLI on a TypeScript project: callers found by binding, or exit 2 when they cannot be.
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { tmpdir } from "node:os";

const CLI = fileURLToPath(new URL("./cli.ts", import.meta.url));

interface RunOptions {
  cwd: string;
  env?: NodeJS.ProcessEnv;
}

interface Run {
  status: number | undefined;
  stdout: string;
  stderr: string;
}

function sarhad(args: string[], options: RunOptions): Run {
  const run = spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", cwd: options.cwd, timeout: 60_000, env: options.env });
  return { status: run.status ?? undefined, stdout: run.stdout, stderr: run.stderr };
}

function git(args: string[], options: RunOptions): void {
  const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
  spawnSync("git", args, { cwd: options.cwd, encoding: "utf8", timeout: 60_000, env });
}

function repoWith(files: Record<string, string>): string {
  const repo = mkdtempSync(join(tmpdir(), "sarhad-callers-e2e-"));
  git(["init", "-q", "-b", "main"], { cwd: repo });
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(repo, path, ".."), { recursive: true });
    writeFileSync(join(repo, path), text);
  }
  git(["add", "-A"], { cwd: repo });
  git(["commit", "-qm", "base"], { cwd: repo });
  return repo;
}

interface JsonUnit { file: string; lines?: [number, number]; entities: string[] }
interface JsonChunk { units: JsonUnit[] }
interface JsonReport { chunks: JsonChunk[] }

function unitsOf(run: Run): [string, [number, number] | undefined, string[]][][] {
  assert.equal(run.status, 0, run.stderr);
  const parsed: JsonReport = JSON.parse(run.stdout);
  return parsed.chunks.map((chunk) => chunk.units.map((unit) => [unit.file, unit.lines, unit.entities]));
}

const MONEY = {
  "tsconfig.json": '{ "compilerOptions": { "module": "nodenext", "strict": true, "allowImportingTsExtensions": true, "noEmit": true }, "include": ["src/money.ts"] }\n',
  "src/money.ts": "export function formatMoney(n: number): string {\n  return n.toFixed(2);\n}\n",
  "src/alias.ts": 'import { formatMoney as fm } from "./money.ts";\nexport function aliased(n: number): string {\n  return fm(n);\n}\n',
  "src/ns.ts": 'import * as m from "./money.ts";\nexport function viaNamespace(n: number): string {\n  return m.formatMoney(n);\n}\n',
  "src/reexport.ts": 'export { formatMoney as money } from "./money.ts";\n',
  "src/use.ts": 'import { money } from "./reexport.ts";\nexport function viaReexport(n: number): string {\n  return money(n);\n}\n',
  "src/wire.ts": 'import { formatMoney } from "./money.ts";\nexport function main(report: (f: unknown) => string): string {\n  return report({ format: formatMoney });\n}\n',
  "src/other.ts": "function formatMoney(n: number): string {\n  return `$${n}`;\n}\nexport function unrelated(n: number): string {\n  return formatMoney(n);\n}\n",
  "tools/py.py": "def format_money(n):\n    return n\n",
};

test("split callers: finds callers by binding, through aliases, namespaces, re-exports and values, in files outside the tsconfig, not a same-name function", () => {
  const repo = repoWith(MONEY);
  const run = sarhad(["split", "callers", ".", "--symbol", "src/money.ts::formatMoney", "--max-tokens", "4000", "--json"], { cwd: repo });
  assert.deepEqual(unitsOf(run), [[
    ["src/alias.ts", [2, 4], ["aliased"]],
    ["src/ns.ts", [2, 4], ["viaNamespace"]],
    ["src/use.ts", [2, 4], ["viaReexport"]],
    ["src/wire.ts", [2, 4], ["main"]],
  ]]);
});

test("split callers: exits 2 when the callers cannot be resolved, never reporting none", () => {
  const repo = repoWith(MONEY);
  const symbol = ["split", "callers", ".", "--symbol", "src/money.ts::formatMoney", "--max-tokens", "4000"];
  const noServer = sarhad(symbol, { cwd: repo, env: { ...process.env, SWARM_TSC: join(repo, "no-such-tsc") } });
  const python = sarhad(["split", "callers", ".", "--symbol", "tools/py.py::format_money", "--max-tokens", "4000"], { cwd: repo });
  assert.deepEqual([noServer.status, noServer.stdout, noServer.stderr, python.status, python.stderr], [
    2, "", "sarhad: --symbol src/money.ts::formatMoney: could not resolve callers (the TypeScript language server did not start)\n",
    2, "sarhad: --symbol tools/py.py::format_money: could not resolve callers (tools/py.py is not a TypeScript file)\n",
  ]);
});
