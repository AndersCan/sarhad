// A changed or removed exported signature names each out-of-scope file with the line numbers that use it, so the user can find every use site.
import { after, test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";

const CLI = fileURLToPath(new URL("./cli.ts", import.meta.url));

type Report = { changes: unknown[]; warnings: string[]; exit: number; newErrors: unknown[] };

const dirs: string[] = [];
after(() => { for (const dir of dirs) rmSync(dir, { recursive: true, force: true }); });

const FILES: Record<string, string> = {
  "tsconfig.json": `{ "compilerOptions": { "strict": true, "target": "es2022", "module": "nodenext", "declaration": true, "skipLibCheck": true }, "include": ["src"] }\n`,
  "src/lib.ts": "export function total(a: number): number {\n  return a;\n}\n",
  "src/use.ts": 'import { total } from "./lib.js";\n\nexport const x = total(1);\nexport const y = total(2);\n',
  ".scopes/t.yaml": "src/lib.ts: any\n",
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
  const dir = mkdtempSync(join(tmpdir(), "sarhad-removed-users-"));
  dirs.push(dir);
  write(dir, FILES);
  for (const args of [["init", "-q"], ["config", "user.email", "t@x"], ["config", "user.name", "t"], ["add", "-A"], ["commit", "-qm", "base"]]) {
    const result = spawnSync("git", args, { cwd: dir, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
  }
  assert.equal(cli(["start", dir]).status, 0);
  return dir;
}

test("a removed export names each out-of-scope file with every line that uses it", () => {
  const dir = started();
  write(dir, { "src/lib.ts": "export const other = 1;\n" });
  const result = cli(["check", dir, "--json"]);
  assert.ok(result.status === 0 || result.status === 1, `check exited ${result.status}: ${result.stderr}`);
  const report: Report = JSON.parse(result.stdout);
  const expected = "total sig changed; mentioned outside every scope in src/use.ts:3,4";
  assert.ok(report.warnings.includes(expected), report.warnings.join("\n"));
});

test("a changed signature names each out-of-scope file with every line that uses it", () => {
  const dir = started();
  write(dir, { "src/lib.ts": "export function total(a: number, b: number): number {\n  return a + b;\n}\n" });
  const result = cli(["check", dir, "--json"]);
  assert.ok(result.status === 0 || result.status === 1, `check exited ${result.status}: ${result.stderr}`);
  const report: Report = JSON.parse(result.stdout);
  const expected = "total sig changed; mentioned outside every scope in src/use.ts:3,4";
  assert.ok(report.warnings.includes(expected), report.warnings.join("\n"));
});
