import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const ISOLATE = fileURLToPath(new URL("./isolate.ts", import.meta.url));

// The child uses the real disk defaults: it prints its folder, then ends itself with the signal.
function runAndSignal(signal: NodeJS.Signals) {
  const script = `
    import { isolateConfigDirs } from ${JSON.stringify(ISOLATE)};
    const env = {};
    isolateConfigDirs(env);
    console.log(env.SARHAD_TEST_CONFIG_ROOT);
    process.kill(process.pid, ${JSON.stringify(signal)});
    setTimeout(() => {}, 1000);
  `;
  return spawnSync(process.execPath, ["--input-type=module", "-e", script], { encoding: "utf8", timeout: 60_000 });
}

for (const signal of ["SIGTERM", "SIGINT"] as const) {
  test(`a run ended by ${signal} removes the isolated config folder`, () => {
    const run = runAndSignal(signal);
    const root = run.stdout.trim();
    try {
      assert.ok(root.length > 0, `child printed no folder: ${run.stderr}`);
      assert.equal(run.signal, signal, `child should end by ${signal}, got status ${run.status}`);
      assert.equal(existsSync(root), false, `folder ${root} should be removed after ${signal}`);
    } finally {
      if (root) rmSync(root, { recursive: true, force: true });
    }
  });
}
