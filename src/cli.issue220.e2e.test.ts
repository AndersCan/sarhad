// `check` with a truncated plugin cache: the base is refused with the unreadable message, not the raw parser error.
import { after, test } from "node:test";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";

const CLI = fileURLToPath(new URL("./cli.ts", import.meta.url));
const dirs: string[] = [];
after(() => { for (const dir of dirs) rmSync(dir, { recursive: true, force: true }); });

const TSCONFIG = `{ "compilerOptions": { "strict": true, "target": "es2022", "module": "nodenext", "declaration": true, "skipLibCheck": true }, "include": ["src"] }\n`;

interface RunOptions { args: string[]; cwd: string }
function run(cmd: string, options: RunOptions) {
  return spawnSync(cmd, options.args, { cwd: options.cwd, encoding: "utf8", timeout: 60_000 });
}

interface FindFileOptions { name: string }
/** The first file named options.name under dir, searched depth-first. */
function findFile(dir: string, options: FindFileOptions): string | undefined {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) {
      const found = findFile(path, options);
      if (found) return found;
    } else if (entry === options.name) {
      return path;
    }
  }
  return undefined;
}

test("sarhad#220: check with a truncated plugin cache exits 2 with the unreadable message and the start-again hint", () => {
  const dir = mkdtempSync(join(tmpdir(), "sarhad-truncated-cache-"));
  dirs.push(dir);
  mkdirSync(join(dir, "src"));
  writeFileSync(join(dir, "tsconfig.json"), TSCONFIG);
  writeFileSync(join(dir, "src", "a.ts"), "export function foo(n: number): number {\n  return n + 1;\n}\n");
  for (const args of [["init", "-q"], ["config", "user.email", "t@x"], ["config", "user.name", "t"], ["add", "-A"], ["commit", "-qm", "base"]]) {
    assert.equal(run("git", { args, cwd: dir }).status, 0);
  }
  assert.equal(run(process.execPath, { args: [CLI, "start", dir], cwd: dir }).status, 0);

  const cache = findFile(join(dir, ".git", "sarhad"), { name: "tsc.root-paths.json" });
  assert.ok(cache, "start should write a tsc.root-paths.json cache");
  writeFileSync(cache, '{"plugin":"tsc","api":[');
  assert.ok(readFileSync(cache, "utf8").length > 0);

  const result = run(process.execPath, { args: [CLI, "check", dir], cwd: dir });
  assert.equal(result.status, 2, result.stderr);
  const line = result.stderr.split("\n").find((text) => text.startsWith("sarhad:")) ?? "";
  assert.match(line, /^sarhad: base [0-9a-f]{12} has an unreadable plugin cache; run 'sarhad start .+' again$/);
  assert.doesNotMatch(result.stderr, /Unexpected end of JSON input/);
});
