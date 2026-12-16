// Adversarial review repros for the stashed snapshot base path of start.
import { after, test } from "node:test";
import { dirname, join } from "node:path";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { isCheckReport } from "./is-check-report.ts";

const CLI = fileURLToPath(new URL("../cli.ts", import.meta.url));
const dirs: string[] = [];
after(() => { for (const dir of dirs) rmSync(dir, { recursive: true, force: true }); });

interface GitOptions { args: string[] }
interface EditOptions { file: string; from: string; replacement: string }

function cli(args: string[]) { return spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", timeout: 60_000 }); }
function git(dir: string, options: GitOptions): void {
  const result = spawnSync("git", options.args, { cwd: dir, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
}
function write(dir: string, files: Record<string, string>): void {
  for (const fileName of Object.keys(files)) { mkdirSync(dirname(join(dir, fileName)), { recursive: true }); writeFileSync(join(dir, fileName), files[fileName]); }
}
function edit(dir: string, options: EditOptions): void {
  writeFileSync(join(dir, options.file), readFileSync(join(dir, options.file), "utf8").replace(options.from, options.replacement));
}
function init(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "sarhad-rstash-"));
  dirs.push(dir);
  write(dir, {
    "tsconfig.json": `{ "compilerOptions": { "strict": true, "target": "es2022", "module": "nodenext", "declaration": true, "skipLibCheck": true }, "include": ["src"] }\n`,
    "src/a.ts": "export const a = 1;\n", "src/b.ts": "export const b = 1;\n", ...files,
  });
  for (const args of [["init", "-q"], ["config", "user.email", "t@x"], ["config", "user.name", "t"], ["add", "-A"], ["commit", "-qm", "base"]]) git(dir, { args });
  return dir;
}
function check(dir: string) {
  const result = cli(["check", dir, "--json"]);
  const parsed: unknown = JSON.parse(result.stdout);
  if (!isCheckReport(parsed)) throw new Error(`unexpected check report: ${result.stdout}`);
  return { status: result.status, report: parsed, raw: result.stdout + result.stderr };
}

test("review: a new agent claiming a stashed CREEP file is refused, as it is without the stash", () => {
  const dir = init({ ".scopes/x.yaml": "src/a.ts: any\n" });
  edit(dir, { file: "src/a.ts", from: "= 1", replacement: "= 2" });
  assert.equal(cli(["start", dir]).status, 0);
  edit(dir, { file: "src/b.ts", from: "= 1", replacement: "= 2" });
  // Without the stash this layer is refused: "y (matches changed file src/b.ts)".
  write(dir, { ".scopes/y.yaml": "src/b.ts: any\n" });
  const unstashed = cli(["start", dir]);
  assert.equal(unstashed.status, 2, "control: layer refused while b.ts is pending");
  rmSync(join(dir, ".scopes/y.yaml"));
  git(dir, { args: ["stash"] });
  write(dir, { ".scopes/y.yaml": "src/b.ts: any\n" });
  const restarted = cli(["start", dir]);
  git(dir, { args: ["stash", "pop"] });
  const checked = check(dir);
  const row = checked.report.changes.find((change) => change.file === "src/b.ts");
  const restartedStdout = restarted.stdout.trim();
  assert.equal(row?.creep, true, `stash launders CREEP: start exited ${restarted.status} (${restartedStdout}), b.ts creep=${row?.creep}`);
});

test("review: discarding the snapshot's edits then replanning leaves no CREEP from the discard", () => {
  const dir = init({ ".scopes/x.yaml": "src/a.ts: any\n" });
  edit(dir, { file: "src/a.ts", from: "= 1", replacement: "= 2" });
  assert.equal(cli(["start", dir]).status, 0);
  git(dir, { args: ["checkout", "--", "src/a.ts"] }); // abandon the work, new task
  write(dir, { ".scopes/x.yaml": "src/b.ts: any\n" });
  const plain = cli(["start", dir]);
  const replanned = cli(["start", "--replan", dir]);
  const checked = check(dir);
  const plainStderr = plain.stderr.trim();
  assert.equal(checked.status, 0, `plain start exit ${plain.status} (${plainStderr}); --replan exit ${replanned.status}; check after discard: ${checked.raw}`);
});
