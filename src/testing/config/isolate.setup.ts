/**
 * Loaded with --import before every test run: config and cache folders point at a throwaway folder,
 * so a test that runs a real tool cannot read or rewrite the machine's own config.
 * The test runner's child processes inherit the variables, so the parent's folder serves the whole run.
 */
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const MARKER = "SARHAD_TEST_CONFIG_ROOT";

function main(env: NodeJS.ProcessEnv): void {
  if (env[MARKER] !== undefined) return;
  const root = mkdtempSync(join(tmpdir(), "sarhad-test-config-"));
  for (const name of ["config", "cache", "claude"]) mkdirSync(join(root, name));
  env[MARKER] = root;
  env.XDG_CONFIG_HOME = join(root, "config");
  env.XDG_CACHE_HOME = join(root, "cache");
  env.CLAUDE_CONFIG_DIR = join(root, "claude");
  delete env.ZAMBIL_REPO;
  process.on("exit", () => rmSync(root, { recursive: true, force: true }));
}

main(process.env);
