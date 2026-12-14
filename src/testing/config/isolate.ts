/**
 * Loaded with --import before every test run: config and cache folders point at a throwaway folder,
 * so a test that runs a real tool cannot read or rewrite the machine's own config.
 * The test runner's child processes inherit the variables, so the parent's folder serves the whole run.
 */
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";

const MARKER = "SARHAD_TEST_CONFIG_ROOT";
// Captured at load time: isolate.ts must load before the guard preload (guard.setup.ts), which later replaces fs.rmSync; the exit cleanup must still remove the folder.
const removeTree = rmSync;

export interface IsolateOptions {
  makeRoot?: (prefix: string) => string;
  makeDir?: (path: string) => void;
  removeRoot?: (path: string) => void;
  onExit?: (cleanup: () => void) => void;
}

// Real disk default: a fresh temp folder, so each run gets its own config tree that is never the user's.
export function unsafeMakeRoot(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

// Real disk default: the sub-folders must exist before tools write config or cache into them.
export function unsafeMakeDir(path: string): void {
  mkdirSync(path);
}

// Real disk default: force removal keeps the exit handler quiet if a test already deleted files.
export function unsafeRemoveRoot(path: string): void {
  removeTree(path, { recursive: true, force: true });
}

// Real process default: the folder must go away even when the run ends without a normal return.
export function unsafeOnExit(cleanup: () => void): void {
  process.on("exit", cleanup);
}

// Points config, cache and Claude config at a temp folder unless the marker is already set.
export function isolateConfigDirs(env: NodeJS.ProcessEnv, options: IsolateOptions = {}): void {
  const makeRoot = options.makeRoot ?? unsafeMakeRoot;
  const makeDir = options.makeDir ?? unsafeMakeDir;
  const removeRoot = options.removeRoot ?? unsafeRemoveRoot;
  const onExit = options.onExit ?? unsafeOnExit;

  if (env[MARKER] !== undefined) return;
  const root = makeRoot("sarhad-test-config-");
  for (const name of ["config", "cache", "claude"]) makeDir(join(root, name));
  env[MARKER] = root;
  env.XDG_CONFIG_HOME = join(root, "config");
  env.XDG_CACHE_HOME = join(root, "cache");
  env.CLAUDE_CONFIG_DIR = join(root, "claude");
  delete env.ZAMBIL_REPO;
  onExit(() => removeRoot(root));
}
