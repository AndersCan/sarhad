import { existsSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";

const SETUP = fileURLToPath(new URL("./isolate.setup.ts", import.meta.url));
const MARKER = "SARHAD_TEST_CONFIG_ROOT";

interface Seen {
  config?: string;
  cache?: string;
  claude?: string;
  repo?: string;
  marker?: string;
}

// Runs a child with the setup loaded; the child prints the variables it sees as JSON.
function child(env: NodeJS.ProcessEnv): Seen {
  const script = `process.stdout.write(JSON.stringify({
    config: process.env.XDG_CONFIG_HOME, cache: process.env.XDG_CACHE_HOME,
    claude: process.env.CLAUDE_CONFIG_DIR, repo: process.env.ZAMBIL_REPO, marker: process.env.${MARKER} }))`;
  const run = spawnSync(process.execPath, ["--import", SETUP, "-e", script], { encoding: "utf8", env, timeout: 60_000 });
  assert.equal(run.status, 0, run.stderr);
  const seen: Seen = JSON.parse(run.stdout);
  return seen;
}

// The parent's environment without the marker, so the child sets up its own folder.
function baseEnv(extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  delete env[MARKER];
  return { ...env, ...extra };
}

test("setup points config, cache and Claude folders into one new folder under the temp dir and unsets ZAMBIL_REPO", () => {
  const seen = child(baseEnv({ ZAMBIL_REPO: "/somewhere/real", XDG_CONFIG_HOME: "/real/config", XDG_CACHE_HOME: "/real/cache", CLAUDE_CONFIG_DIR: "/real/claude" }));
  assert.ok(seen.marker, "marker is set");
  assert.ok(isAbsolute(seen.marker), `root ${seen.marker} is an absolute path`);
  assert.equal(seen.config, join(seen.marker, "config"));
  assert.equal(seen.cache, join(seen.marker, "cache"));
  assert.equal(seen.claude, join(seen.marker, "claude"));
  assert.equal(seen.repo, undefined);
});

test("setup leaves an existing marker alone so the child reuses the parent's folders", () => {
  const parentRoot = "/work/ceo/test-root-keep";
  const seen = child(baseEnv({ [MARKER]: parentRoot, XDG_CONFIG_HOME: "/keep/config", XDG_CACHE_HOME: "/keep/cache", CLAUDE_CONFIG_DIR: "/keep/claude", ZAMBIL_REPO: "/keep/repo" }));
  assert.deepEqual(seen, { config: "/keep/config", cache: "/keep/cache", claude: "/keep/claude", repo: "/keep/repo", marker: parentRoot });
});

test("setup removes its folder when the process exits", () => {
  const seen = child(baseEnv());
  assert.ok(seen.marker, "marker is set");
  assert.equal(existsSync(seen.marker), false, `${seen.marker} still exists after exit`);
});
