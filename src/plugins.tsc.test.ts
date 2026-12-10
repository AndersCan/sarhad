// The tsc plugin under a fake SWARM_TSC: a hung run must be stopped, and a non-zero exit with stderr must count as a crash.
import { after, test } from "node:test";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";

const CLI = fileURLToPath(new URL("./cli.ts", import.meta.url));

const dirs: string[] = [];
after(() => { for (const dir of dirs) rmSync(dir, { recursive: true, force: true }); });

/** A committed git repo with a tsconfig and one source file, not yet started. */
function repo(): string {
  const dir = mkdtempSync(join(tmpdir(), "sarhad-tsc-"));
  dirs.push(dir);
  writeFileSync(join(dir, "tsconfig.json"), `{ "compilerOptions": { "strict": true, "target": "es2022", "module": "nodenext", "declaration": true }, "include": ["src"] }\n`);
  mkdirSync(join(dir, "src"));
  writeFileSync(join(dir, "src/a.ts"), "export const a = 1;\n");
  for (const args of [["init", "-q"], ["config", "user.email", "t@x"], ["config", "user.name", "t"], ["add", "-A"], ["commit", "-qm", "base"]]) {
    const result = spawnSync("git", args, { cwd: dir, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
  }
  return dir;
}

interface FakeTsc { dir: string; name: string; body: string }

/** An executable fake tsc script in the temp dir. */
function fakeTsc(options: FakeTsc): string {
  const path = join(options.dir, options.name);
  writeFileSync(path, `#!/bin/sh\n${options.body}\n`);
  chmodSync(path, 0o755);
  return path;
}

interface StartOptions { dir: string; tsc: string }

/** Runs `start` with the fake tsc and a 1 s tsc timeout; the 20 s harness timeout fails a hang. */
function start(options: StartOptions) {
  return spawnSync(process.execPath, [CLI, "start", options.dir], {
    encoding: "utf8",
    timeout: 20_000,
    env: { ...process.env, SWARM_TSC: options.tsc, SWARM_TSC_TIMEOUT_MS: "1000" },
  });
}

test("sarhad#49: a tsc that ignores SIGTERM is stopped at the timeout", () => {
  const dir = repo();
  const hung = fakeTsc({ dir, name: "tsc-hang", body: `trap "" TERM\nwhile :; do sleep 1; done` });
  // A hang would be stopped by the harness timeout (signal SIGTERM, status null), not exit 2.
  const started = start({ dir, tsc: hung });
  assert.equal(started.status, 2, `start did not exit 2 within 20 s: signal ${started.signal}, stderr ${started.stderr}`);
});

test("sarhad#23: a tsc that exits non-zero with stderr after partial output is a crash", () => {
  const dir = repo();
  const panics = fakeTsc({ dir, name: "tsc-panic", body: `echo "src/a.ts(1,1): error TS2322: Type 'number' is not assignable to type 'string'."\necho "panic: boom" >&2\nexit 1` });
  const started = start({ dir, tsc: panics });
  assert.equal(started.status, 2, `expected crash exit 2, got ${started.status}; stderr: ${started.stderr}`);
  assert.match(started.stderr, /tsc crashed/);
});
