// Scope layers through the CLI: `start` adds new scope files to the recorded base, or refuses them.
import { after, test } from "node:test";
import { dirname, join } from "node:path";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";

const CLI = fileURLToPath(new URL("../cli.ts", import.meta.url));

const dirs: string[] = [];
after(() => { for (const dir of dirs) rmSync(dir, { recursive: true, force: true }); });

const BASE: Record<string, string> = {
  "tsconfig.json": `{ "compilerOptions": { "strict": true, "target": "es2022", "module": "nodenext", "declaration": true, "skipLibCheck": true }, "include": ["src"] }\n`,
  "src/a.ts": "export const a = 1;\n",
  "src/b.ts": "export const b = 1;\n",
  "README.md": "# notes\n",
};

interface Row { file: string; agents: string[]; creep: boolean }
interface Report { changes: Row[] }
interface GitOptions { args: string[] }
interface EditOptions { file: string; before: string; replacement: string }
interface AgentsOfOptions { file: string }

function cli(args: string[]) {
  return spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", timeout: 60_000 });
}

function git(dir: string, options: GitOptions): void {
  const result = spawnSync("git", options.args, { cwd: dir, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
}

/** A committed repo with the base files and the given files. Not yet started. */
function init(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "sarhad-layer-"));
  dirs.push(dir);
  write(dir, { ...BASE, ...files });
  for (const args of [["init", "-q"], ["config", "user.email", "t@x"], ["config", "user.name", "t"], ["add", "-A"], ["commit", "-qm", "base"]]) git(dir, { args });
  return dir;
}

/** Base repo started once, so a later start has a recorded base. */
function started(files: Record<string, string>): string {
  const dir = init(files);
  assert.equal(cli(["start", dir]).status, 0);
  return dir;
}

function write(dir: string, files: Record<string, string>): void {
  for (const file of Object.keys(files)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), files[file]);
  }
}

function edit(dir: string, options: EditOptions): void {
  const text = readFileSync(join(dir, options.file), "utf8");
  assert.ok(text.includes(options.before), `${options.file} does not contain ${JSON.stringify(options.before)}`);
  writeFileSync(join(dir, options.file), text.replace(options.before, options.replacement));
}

function check(dir: string): { status: number; report: Report } {
  const result = cli(["check", dir, "--json"]);
  assert.ok(result.status === 0 || result.status === 1, `check exited ${result.status}: ${result.stderr}`);
  const report: Report = JSON.parse(result.stdout);
  return { status: result.status ?? -1, report };
}

function agentsOf(report: Report, options: AgentsOfOptions): string[] {
  const row = report.changes.find((change) => change.file === options.file);
  assert.ok(row, `no row for ${options.file}`);
  return row.agents;
}

test("a new child that overlaps a recorded sibling is refused like a new top-level agent", () => {
  const dir = started({ ".scopes/a.yaml": "src/**: any\n", ".scopes/a.c.yaml": "src/a.ts: any\n" });
  edit(dir, { file: "src/a.ts", before: "= 1", replacement: "= 2" });
  write(dir, { ".scopes/a.b.yaml": "src/**: any\n" });
  const restarted = cli(["start", dir]);
  const checked = check(dir);
  const agents = agentsOf(checked.report, { file: "src/a.ts" }).join(",");
  assert.equal(restarted.status, 2, `start exit ${restarted.status}; check agents on src/a.ts: ${agents}; stdout: ${restarted.stdout}`);
});

test("a new child that overlaps a recorded sibling on a clean tree is refused", () => {
  const dir = started({ ".scopes/a.yaml": "src/**: any\n", ".scopes/a.c.yaml": "src/new.ts: any\n" });
  write(dir, { ".scopes/a.b.yaml": "src/**: any\n" });
  const restarted = cli(["start", dir]);
  assert.equal(restarted.status, 2, `start exit ${restarted.status}; stdout: ${restarted.stdout}`);
});

test("a child layered on a working leaf is refused, since its pending edit outside the child would be unclaimed", () => {
  const dir = started({ ".scopes/a.yaml": "src/**: any\n" });
  edit(dir, { file: "src/b.ts", before: "= 1", replacement: "= 2" });
  write(dir, { ".scopes/a.b.yaml": "src/a.ts: any\n" });
  const restarted = cli(["start", dir]);
  assert.equal(restarted.status, 2, `start exit ${restarted.status}; stderr: ${restarted.stderr}`);
  assert.ok(restarted.stderr.includes("a.b (leaves src/b.ts unclaimed)"), restarted.stderr);
});

test("children splitting the two ends of a pending move are refused, since no one agent holds both ends", () => {
  const dir = started({ ".scopes/a.yaml": "src/**: any\n", "src/a.ts": "export const a = 1;\nexport function f(): number { return 1; }\n" });
  writeFileSync(join(dir, "src/a.ts"), "export const a = 1;\n");
  writeFileSync(join(dir, "src/b.ts"), "export const b = 1;\nexport function f(): number { return 1; }\n");
  write(dir, { ".scopes/a.b.yaml": "src/a.ts: any\n", ".scopes/a.c.yaml": "src/b.ts: any\n" });
  const restarted = cli(["start", dir]);
  assert.equal(restarted.status, 2, `start exit ${restarted.status}; stderr: ${restarted.stderr}`);
  assert.match(restarted.stderr, /unclaimed/);
});

test("a child whose edit list covers the pending edit is added, and check still claims it", () => {
  const dir = started({ ".scopes/a.yaml": "src/**: any\n" });
  edit(dir, { file: "src/b.ts", before: "= 1", replacement: "= 2" });
  write(dir, { ".scopes/a.b.yaml": "src/b.ts:\n  edit: [b]\n" });
  const restarted = cli(["start", dir]);
  assert.equal(restarted.status, 0, restarted.stderr);
  assert.deepEqual(agentsOf(check(dir).report, { file: "src/b.ts" }), ["a.b"]);
});
