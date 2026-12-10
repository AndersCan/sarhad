// A scope file that does not parse: start records it, check refuses it and names the fix.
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

const BASE: Record<string, string> = {
  "tsconfig.json": `{ "compilerOptions": { "strict": true, "target": "es2022", "module": "nodenext", "declaration": true, "skipLibCheck": true }, "include": ["src"] }\n`,
  "src/a.ts": "export const a = 1;\n",
  "src/b.ts": "export const b = 1;\n",
  "README.md": "# notes\n",
};

/** Runs the CLI with args; output stays in memory so nothing lands in the repo. */
function cli(args: string[]) {
  return spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", timeout: 60_000 });
}

/** Base repo plus the given files, committed. Returns its dir, not yet started. */
function init(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "sarhad-scopes-yaml-"));
  dirs.push(dir);
  const all = { ...BASE, ...files };
  for (const file of Object.keys(all)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), all[file]);
  }
  for (const args of [["init", "-q"], ["config", "user.email", "t@x"], ["config", "user.name", "t"], ["add", "-A"], ["commit", "-qm", "base"]]) {
    const result = spawnSync("git", args, { cwd: dir, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
  }
  return dir;
}

test("sarhad#157: a committed scope file that is not valid YAML makes start exit 2 and name the file and the fix", () => {
  const dir = init({ ".scopes/alpha.yml": '"src/a.ts": [\n' });
  const started = cli(["start", dir]);
  assert.equal(started.status, 2, started.stdout);
  assert.ok(started.stderr.includes(".scopes/alpha.yml:"), started.stderr);
  assert.ok(started.stderr.includes("fix .scopes, then run 'sarhad start"), started.stderr);
});

test("sarhad#141: duplicate scope files make start exit 2 and name the fix", () => {
  const dir = init({ ".scopes/alpha.yaml": "src/a.ts:\n  edit: [a]\n", ".scopes/alpha.yml": "src/b.ts:\n  edit: [b]\n" });
  const started = cli(["start", dir]);
  assert.equal(started.status, 2, started.stdout);
  assert.ok(started.stderr.includes("keep one file per agent; fix .scopes, then run 'sarhad start"), started.stderr);
});

test("sarhad#192: a scope file that is a bare number makes start exit 2 and record no base", () => {
  const dir = init({ ".scopes/alpha.yaml": "42\n" });
  const started = cli(["start", dir]);
  assert.equal(started.status, 2, started.stdout);
  assert.ok(started.stderr.includes('.scopes/alpha.yaml: "42" is not a mapping of globs'), started.stderr);
  assert.doesNotMatch(started.stdout, /recorded/);
});
