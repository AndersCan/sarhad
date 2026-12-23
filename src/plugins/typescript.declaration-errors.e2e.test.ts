import assert from "node:assert/strict";
import { after, test } from "node:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { config } from "../config.ts";
import { declares } from "./typescript.ts";

/**
 * The issue's example, run through the CLI in two project kinds: a noEmit project (no declarations) gets no TS4xxx
 * errors; a project with `declaration: true` still gets TS4058.
 */
const CLI = fileURLToPath(new URL("../cli.ts", import.meta.url));
const dirs: string[] = [];
after(() => { for (const dir of dirs) rmSync(dir, { recursive: true, force: true }); });

const HIDDEN = "interface Hidden { value: number }\nexport function makeHidden(): Hidden { return { value: 1 } }\n";
const USE = "import { makeHidden } from \"./hidden.ts\"\nexport const start = 1\nexport function wrap() { return { inner: makeHidden() } }\n";

interface ProjectOptions {
  extra: Record<string, unknown>;
}

/** A git repo whose base commit holds the example before its edit; the edit is written after `start`, as the issue ran it. */
function project(options: ProjectOptions): string {
  const dir = mkdtempSync(join(tmpdir(), "sarhad-declaration-errors-"));
  dirs.push(dir);
  const compilerOptions = { strict: true, module: "ESNext", moduleResolution: "Bundler", allowImportingTsExtensions: true, ...options.extra };
  writeFileSync(join(dir, "tsconfig.json"), JSON.stringify({ compilerOptions, include: ["src"] }));
  mkdirSync(join(dir, "src"));
  mkdirSync(join(dir, ".scopes"));
  writeFileSync(join(dir, ".scopes/a.yaml"), "\"src/**\": any\n");
  writeFileSync(join(dir, "src/hidden.ts"), HIDDEN);
  writeFileSync(join(dir, "src/use.ts"), "export const start = 1\n");
  for (const args of [["init", "-q"], ["add", "-A"], ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "base"]]) {
    const result = spawnSync("git", ["-C", dir, ...args], { encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
  }
  return dir;
}

test("a noEmit project gets no TS4xxx error from check and exits 0", () => {
  const dir = project({ extra: { noEmit: true, target: "ESNext" } });
  const options = { encoding: "utf8" as const, cwd: dir, timeout: 60_000 };
  const started = spawnSync(process.execPath, [CLI, "start", dir], options);
  assert.equal(started.status, 0, started.stderr);
  writeFileSync(join(dir, "src/use.ts"), USE);
  const checked = spawnSync(process.execPath, [CLI, "check", dir], options);
  assert.doesNotMatch(checked.stdout + checked.stderr, /TS4\d{3}/);
  assert.match(checked.stdout, /tsc: \+0 errors/);
  assert.equal(checked.status, 0, checked.stdout);
});

test("a config read killed by a signal throws instead of keeping every error", () => {
  const dir = mkdtempSync(join(tmpdir(), "sarhad-showconfig-killed-"));
  dirs.push(dir);
  const fake = join(dir, "tsc-killed");
  writeFileSync(fake, "#!/bin/sh\nkill -9 $$\n", { mode: 0o755 });
  const saved = config.tscPath;
  config.tscPath = fake;
  try {
    assert.throws(() => declares({ dir }), /SIGKILL/);
  } finally {
    config.tscPath = saved;
  }
});

test("a project with declaration: true still gets its TS4058 from check", () => {
  const dir = project({ extra: { declaration: true, noEmit: true, target: "ESNext" } });
  const options = { encoding: "utf8" as const, cwd: dir, timeout: 60_000 };
  const started = spawnSync(process.execPath, [CLI, "start", dir], options);
  assert.equal(started.status, 0, started.stderr);
  writeFileSync(join(dir, "src/use.ts"), USE);
  const checked = spawnSync(process.execPath, [CLI, "check", dir], options);
  assert.match(checked.stdout, /TS4058/);
  assert.equal(checked.status, 1, checked.stdout);
});
