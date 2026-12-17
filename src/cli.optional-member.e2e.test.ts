// An optional member added to an exported interface cannot break a user, so `check` stays quiet about it; a required one still warns.
import { after, test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";

const CLI = fileURLToPath(new URL("./cli.ts", import.meta.url));

type Row = { file: string; path: string; sig: boolean; api?: unknown };
type Report = { changes: Row[]; warnings: string[]; exit: number; newErrors: unknown[] };

const dirs: string[] = [];
after(() => { for (const dir of dirs) rmSync(dir, { recursive: true, force: true }); });

const FILES: Record<string, string> = {
  "tsconfig.json": `{ "compilerOptions": { "strict": true, "target": "es2022", "module": "nodenext", "declaration": true, "skipLibCheck": true }, "include": ["src"] }\n`,
  "src/types.ts": "export interface Options { a: string; }\n",
  "src/use.ts": 'import type { Options } from "./types.js";\n\nexport const o: Options = { a: "x" };\n',
  ".scopes/t.yaml": "src/types.ts: any\n",
  "README.md": "# notes\n",
};

function write(dir: string, files: Record<string, string>): void {
  for (const file of Object.keys(files)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), files[file]);
  }
}

function cli(args: string[]) {
  return spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", timeout: 60_000 });
}

/** A committed repo holding FILES, with `start` already run. */
function started(): string {
  const dir = mkdtempSync(join(tmpdir(), "sarhad-optional-"));
  dirs.push(dir);
  write(dir, FILES);
  for (const args of [["init", "-q"], ["config", "user.email", "t@x"], ["config", "user.name", "t"], ["add", "-A"], ["commit", "-qm", "base"]]) {
    const result = spawnSync("git", args, { cwd: dir, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
  }
  assert.equal(cli(["start", dir]).status, 0);
  return dir;
}

interface EditTypesOptions { next: string }

function editTypes(dir: string, options: EditTypesOptions): void {
  write(dir, { "src/types.ts": options.next });
}

test("an added optional member to an exported interface is not warned about, and its row is sig with an api", () => {
  const dir = started();
  editTypes(dir, { next: "export interface Options {\n  a: string;\n  b?: number;\n}\n" });
  const result = cli(["check", dir, "--json"]);
  assert.equal(result.status, 0, result.stderr);
  const report: Report = JSON.parse(result.stdout);
  assert.equal(report.exit, 0);
  assert.equal(report.newErrors.length, 0);
  assert.ok(!report.warnings.some((w) => w.includes("Options sig changed")), report.warnings.join("\n"));
  const row = report.changes.find((c) => c.file === "src/types.ts" && c.path === "Options");
  const rows = report.changes.map((c) => `${c.file}::${c.path}`);
  const listed = rows.join(" ");
  assert.ok(row, `no Options row in ${listed}`);
  assert.equal(row.sig, true);
  assert.notEqual(row.api, undefined);
});

test("an added required member to an exported interface still warns that it is mentioned outside every scope", () => {
  const dir = started();
  editTypes(dir, { next: "export interface Options {\n  a: string;\n  b: number;\n}\n" });
  const result = cli(["check", dir, "--json"]);
  assert.ok(result.status === 0 || result.status === 1, `check exited ${result.status}: ${result.stderr}`);
  const report: Report = JSON.parse(result.stdout);
  assert.ok(report.warnings.includes("Options sig changed; mentioned outside every scope in src/use.ts:1,3"), report.warnings.join("\n"));
});
