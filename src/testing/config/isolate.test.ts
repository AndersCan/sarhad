import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { isolateConfigDirs, type UnsafeOnSignalOptions } from "./isolate.ts";

const ROOT = "/fake/tmp/sarhad-test-config-abc";
const MARKER = "SARHAD_TEST_CONFIG_ROOT";

interface Calls {
  makeRoot: string[];
  makeDir: string[];
  removeRoot: string[];
  onExit: Array<() => void>;
  onSignal: Array<{ signal: string; cleanup: () => void }>;
}

function fakes() {
  const calls: Calls = { makeRoot: [], makeDir: [], removeRoot: [], onExit: [], onSignal: [] };
  const fake = {
    makeRoot(prefix: string): string {
      calls.makeRoot.push(prefix);
      return ROOT;
    },
    makeDir(path: string): void {
      calls.makeDir.push(path);
    },
    removeRoot(path: string): void {
      calls.removeRoot.push(path);
    },
    onExit(cleanup: () => void): void {
      calls.onExit.push(cleanup);
    },
    onSignal(signal: NodeJS.Signals, options: UnsafeOnSignalOptions): void {
      calls.onSignal.push({ signal, cleanup: options.cleanup });
    },
  };
  return { calls, options: fake };
}

test("without the marker, creates the root and sets marker and config variables", () => {
  const { calls, options } = fakes();
  const env: NodeJS.ProcessEnv = {
    PATH: "/usr/bin",
    XDG_CONFIG_HOME: "/home/user/.config",
    XDG_CACHE_HOME: "/home/user/.cache",
    CLAUDE_CONFIG_DIR: "/home/user/.claude",
    ZAMBIL_REPO: "/home/user/zambil",
  };

  isolateConfigDirs(env, options);

  assert.deepEqual(calls.makeRoot, ["sarhad-test-config-"]);
  assert.deepEqual(calls.makeDir, [
    join(ROOT, "config"),
    join(ROOT, "cache"),
    join(ROOT, "claude"),
  ]);
  assert.equal(env[MARKER], ROOT);
  assert.equal(env.XDG_CONFIG_HOME, join(ROOT, "config"));
  assert.equal(env.XDG_CACHE_HOME, join(ROOT, "cache"));
  assert.equal(env.CLAUDE_CONFIG_DIR, join(ROOT, "claude"));
  assert.equal("ZAMBIL_REPO" in env, false);
  assert.equal(env.PATH, "/usr/bin");
});

test("with the marker already set, leaves the env unchanged and calls no handler", () => {
  const { calls, options } = fakes();
  const env: NodeJS.ProcessEnv = {
    [MARKER]: "/elsewhere",
    XDG_CONFIG_HOME: "/x/config",
    ZAMBIL_REPO: "/x/zambil",
  };
  const before = { ...env };

  isolateConfigDirs(env, options);

  assert.deepEqual(env, before);
  assert.deepEqual(calls.makeRoot, []);
  assert.deepEqual(calls.makeDir, []);
  assert.deepEqual(calls.removeRoot, []);
  assert.deepEqual(calls.onExit, []);
  assert.deepEqual(calls.onSignal, []);
});

test("the cleanup given to onExit removes the root, and nothing is removed before it runs", () => {
  const { calls, options } = fakes();
  const env: NodeJS.ProcessEnv = {};

  isolateConfigDirs(env, options);

  assert.equal(calls.onExit.length, 1);
  assert.deepEqual(calls.removeRoot, []);
  calls.onExit[0]();
  assert.deepEqual(calls.removeRoot, [ROOT]);
});

test("SIGTERM and SIGINT each get a cleanup that removes the root", () => {
  const { calls, options } = fakes();
  const env: NodeJS.ProcessEnv = {};

  isolateConfigDirs(env, options);

  assert.deepEqual(
    calls.onSignal.map((entry) => entry.signal),
    ["SIGTERM", "SIGINT"],
  );
  assert.deepEqual(calls.removeRoot, []);
  for (const entry of calls.onSignal) entry.cleanup();
  assert.deepEqual(calls.removeRoot, [ROOT, ROOT]);
});
