// Suppression WARNs: one per new comment, named at its innermost entity. A real git repo in a temp dir, `start`, an edit, `check --json`.
import { after, test } from "node:test";
import { dirname, join } from "node:path";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";

const CLI = fileURLToPath(new URL("./cli.ts", import.meta.url));

type Row = { file: string; path: string; type: string };
type Report = { changes: Row[]; warnings: string[]; exit: number };
interface Edit { file: string; before: string; after: string }

const dirs: string[] = [];
after(() => { for (const dir of dirs) rmSync(dir, { recursive: true, force: true }); });

const BASE: Record<string, string> = {
  "tsconfig.json": `{ "compilerOptions": { "strict": true, "target": "es2022", "module": "nodenext", "declaration": true, "skipLibCheck": true }, "include": ["src"] }\n`,
  "src/a.ts": `import { x } from "./b.js";

export function foo(n: number): number {
  return n + x;
}

export class Box {
  size = 1;
  grow(): void {
    this.size++;
  }
}
`,
  "src/b.ts": "export const x = 1;\n",
  "README.md": "# notes\n",
};

/** Runs the CLI with args; output stays in memory so nothing lands in the repo. */
function cli(args: string[]) {
  return spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", timeout: 60_000 });
}

function write(dir: string, files: Record<string, string>): void {
  for (const file of Object.keys(files)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), files[file]);
  }
}

/** Replaces the one occurrence of `before` in an existing file. */
function edit(dir: string, change: Edit): void {
  const text = readFileSync(join(dir, change.file), "utf8");
  assert.ok(text.includes(change.before), `${change.file} does not contain ${JSON.stringify(change.before)}`);
  writeFileSync(join(dir, change.file), text.replace(change.before, change.after));
}

/** Base repo plus `.scopes/<agent>.yaml` files, committed, then `sarhad start`. */
function repo(scopes: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "sarhad-suppress-"));
  dirs.push(dir);
  const scopeFiles: Record<string, string> = {};
  for (const agent of Object.keys(scopes)) scopeFiles[`.scopes/${agent}.yaml`] = scopes[agent];
  write(dir, { ...BASE, ...scopeFiles });
  for (const args of [["init", "-q"], ["config", "user.email", "t@x"], ["config", "user.name", "t"], ["add", "-A"], ["commit", "-qm", "base"]]) {
    const result = spawnSync("git", args, { cwd: dir, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
  }
  assert.equal(cli(["start", dir]).status, 0);
  return dir;
}

/** Runs `check --json` and returns its report, expecting exit 0 or 1. */
function check(dir: string): Report {
  const result = cli(["check", dir, "--json"]);
  assert.ok(result.status === 0 || result.status === 1, `check exited ${result.status}: ${result.stderr}`);
  const report: Report = JSON.parse(result.stdout);
  return { ...report, exit: result.status ?? -1 };
}

test("sarhad#34: a suppression added in a class body is named even when a member also gets one", () => {
  const dir = repo({ f: "src/a.ts:\n  edit: [Box]\n" });
  edit(dir, { file: "src/a.ts", before: "  grow(): void {", after: "  // @ts-ignore\n  grow(): void {" });
  edit(dir, { file: "src/a.ts", before: "    this.size++;", after: "    // @ts-ignore\n    this.size++;" });
  const report = check(dir);
  assert.deepEqual([...report.warnings].sort(), [
    "new suppression in src/a.ts::Box: // @ts-ignore",
    "new suppression in src/a.ts::Box::grow: // @ts-ignore",
  ]);
  assert.equal(report.exit, 0);
});
