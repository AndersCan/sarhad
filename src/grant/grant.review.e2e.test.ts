// Review: a child edit list is checked against the union of its parent's scopes, but check grants a rename only from one scope holding both names.
import { after, test } from "node:test";
import { dirname, join } from "node:path";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";

const CLI = fileURLToPath(new URL("../cli.ts", import.meta.url));
const dirs: string[] = [];
after(() => { for (const dir of dirs) rmSync(dir, { recursive: true, force: true }); });

function cli(args: string[]) {
  return spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", timeout: 60_000 });
}
interface GitOptions {
  args: string[];
}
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

test("a child may not rename x to y when no single parent scope lets the parent do it", () => {
  const dir = mkdtempSync(join(tmpdir(), "sarhad-review-"));
  dirs.push(dir);
  write(dir, {
    "tsconfig.json": `{ "compilerOptions": { "strict": true, "target": "es2022", "module": "nodenext", "declaration": true, "skipLibCheck": true }, "include": ["src"] }\n`,
    "src/a.ts": "export function x(): number {\n  return 1;\n}\n",
    ".scopes/a.yaml": "src/a.ts:\n  edit: [x]\nsrc/*.ts:\n  edit: [y]\n",
  });
  for (const args of [["init", "-q"], ["config", "user.email", "t@x"], ["config", "user.name", "t"], ["add", "-A"], ["commit", "-qm", "base"]]) git(dir, { args });
  assert.equal(cli(["start", dir]).status, 0);
  write(dir, { "src/a.ts": "export function y(): number {\n  return 1;\n}\n" });
  // The parent's own scopes cannot rename x to y: check calls it CREEP.
  const parentOnly = cli(["check", dir, "--json"]);
  assert.equal(parentOnly.status, 1, parentOnly.stdout);
  write(dir, { ".scopes/a.b.yaml": "src/a.ts:\n  edit: [x, y]\n" });
  const restarted = cli(["start", dir]);
  const checked = cli(["check", dir, "--json"]);
  assert.ok(restarted.status === 2 || checked.status === 1, `a.b got a rename a never had: start ${restarted.status} ${restarted.stdout}\ncheck ${checked.status} ${checked.stdout}`);
});
