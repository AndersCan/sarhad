// A real git repo in a temp dir: `start`, an edit to the file's top level, then `check`.
import { after, test } from "node:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";

const CLI = fileURLToPath(new URL("./cli.ts", import.meta.url));

type Row = {
  file: string; path: string; type: string;
  agents: string[]; why: string; creep: boolean; overlap: boolean;
  linesAdded: number; linesRemoved: number;
  imports?: { changed: boolean; linesAdded: number; linesRemoved: number };
  statements?: { changed: boolean; linesAdded: number; linesRemoved: number };
};
type Report = { changes: Row[]; cosmetic: string[]; newErrors: unknown[]; warnings: string[]; exit: number };

interface EditOptions { file: string; before: string; after: string }

const dirs: string[] = [];
after(() => { for (const dir of dirs) rmSync(dir, { recursive: true, force: true }); });

const BASE: Record<string, string> = {
  "tsconfig.json": `{ "compilerOptions": { "strict": true, "target": "es2022", "module": "nodenext", "declaration": true, "skipLibCheck": true }, "include": ["src"] }\n`,
  "src/a.ts": `import { x } from "./b.js";

export function foo(n: number): number {
  return n + x;
}
`,
  "src/b.ts": "export const x = 1;\n",
  "README.md": "# notes\n",
};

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

/** Replaces the one occurrence of `before` in an existing file. */
function edit(dir: string, options: EditOptions): void {
  const text = readFileSync(join(dir, options.file), "utf8");
  assert.ok(text.includes(options.before), `${options.file} does not contain ${JSON.stringify(options.before)}`);
  writeFileSync(join(dir, options.file), text.replace(options.before, options.after));
}

/** A base repo with `.scopes/<agent>.yaml` files, committed, then `sarhad start`. Returns its dir. */
function repo(scopes: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "sarhad-toplevel-"));
  dirs.push(dir);
  const scopeFiles: Record<string, string> = {};
  for (const agent of Object.keys(scopes)) scopeFiles[`.scopes/${agent}.yaml`] = scopes[agent];
  write(dir, { ...BASE, ...scopeFiles });
  const setup: string[][] = [["init", "-q"], ["config", "user.email", "t@x"], ["config", "user.name", "t"], ["add", "-A"], ["commit", "-qm", "base"]];
  for (const args of setup) {
    const result = spawnSync("git", args, { cwd: dir, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
  }
  assert.equal(cli(["start", dir]).status, 0);
  return dir;
}

test("a statement appended at top level outside the edit list is CREEP, and the text report says statements", () => {
  const dir = repo({ f: "src/a.ts:\n  edit: [foo]\n" });
  edit(dir, { file: "src/a.ts", before: "  return n + x;\n}\n", after: "  return n + x;\n}\nconsole.log(\"x\");\n" });
  const result = cli(["check", dir, "--json"]);
  assert.ok(result.status === 0 || result.status === 1, `check exited ${result.status}: ${result.stderr}`);
  const report: Report = JSON.parse(result.stdout);
  const top = report.changes.find((c) => c.file === "src/a.ts" && c.path === "<top-level>");
  assert.ok(top);
  assert.equal(top.creep, true);
  assert.equal(result.status, 1);

  const text = cli(["check", dir]);
  assert.match(text.stdout, /~ <top-level>\s+statements \+1\/-0\s+CREEP/);
});

test("an import added at top level is in scope for an edit-list agent: no CREEP, and the text report says imports", () => {
  const dir = repo({ f: "src/a.ts:\n  edit: [foo]\n" });
  edit(dir, {
    file: "src/a.ts",
    before: "import { x } from \"./b.js\";\n",
    after: "import { x } from \"./b.js\";\nimport { x as other } from \"./b.js\";\n",
  });
  const result = cli(["check", dir, "--json"]);
  assert.equal(result.status, 0, result.stderr);
  const report: Report = JSON.parse(result.stdout);
  const top = report.changes.find((c) => c.file === "src/a.ts" && c.path === "<top-level>");
  assert.ok(top);
  assert.equal(top.creep, false);

  const text = cli(["check", dir]);
  assert.match(text.stdout, /~ <top-level>\s+imports \+1\/-0/);
});
