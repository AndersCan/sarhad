/**
 * Unit tests must not touch the disk or spawn processes. Guarding replaces the write and spawn functions
 * of node:fs, node:fs/promises and node:child_process with stubs that throw, so a unit test that tries
 * fails loudly. End-to-end tests (*.e2e.test.ts) are left alone.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import fsPromises from "node:fs/promises";
import childProcess from "node:child_process";
import { syncBuiltinESMExports } from "node:module";

export interface GuardModules {
  fs: Record<string, unknown>;
  fsPromises: Record<string, unknown>;
  childProcess: Record<string, unknown>;
}

export interface GuardOptions {
  modules?: GuardModules;
  sync?: () => void;
}

interface GuardTarget {
  key: string;
  names: readonly string[];
  exports: Record<string, unknown>;
}

// The write and spawn functions of the three modules that a unit test may not call.
export const GUARDED = {
  fs: [
    "mkdtempSync", "mkdtemp", "writeFileSync", "writeFile", "appendFileSync", "appendFile",
    "mkdirSync", "mkdir", "rmSync", "rm", "unlinkSync", "unlink", "renameSync", "rename",
    "copyFileSync", "copyFile", "cpSync", "cp", "symlinkSync", "symlink",
    "createWriteStream", "truncateSync", "truncate", "linkSync", "link",
  ],
  fsPromises: [
    "mkdtemp", "writeFile", "appendFile", "mkdir", "rm", "unlink", "rename", "copyFile", "cp", "symlink",
    "truncate", "link",
  ],
  childProcess: ["spawn", "spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork"],
} as const;

// Only the unit test files named *.test.ts are guarded; e2e files and anything else are left alone.
export function isUnitTestFile(path: string | undefined): path is string {
  if (path === undefined) return false;
  return path.endsWith(".test.ts") && !path.endsWith(".e2e.test.ts");
}

// Replaces each guarded function that the module has with a stub that throws, so a unit test fails at the call.
function guardTarget(file: string, target: GuardTarget): void {
  for (const name of target.names) {
    if (!(name in target.exports)) continue;
    const label = `${target.key}.${name}`;
    target.exports[name] = () => {
      assert.fail(
        `${label} called in unit test ${file}: unit tests write no files and spawn no processes; pass a fake, or rename the file *.e2e.test.ts`,
      );
    };
  }
}

// Guards a unit test file's write and spawn functions, then syncs the ESM named exports so imports see the stubs.
export function guardUnitTestIO(file: string | undefined, options: GuardOptions = {}): boolean {
  if (!isUnitTestFile(file)) return false;
  const modules = options.modules ?? unsafeModules();
  const sync = options.sync ?? unsafeSync;
  const targets: GuardTarget[] = [
    { key: "fs", names: GUARDED.fs, exports: modules.fs },
    { key: "fsPromises", names: GUARDED.fsPromises, exports: modules.fsPromises },
    { key: "childProcess", names: GUARDED.childProcess, exports: modules.childProcess },
  ];
  for (const target of targets) guardTarget(file, target);
  sync();
  return true;
}

// The real default (CommonJS) objects; replacing their functions is what named ESM imports see after a sync.
export function unsafeModules(): GuardModules {
  return { fs, fsPromises, childProcess };
}

// Copies the replaced CommonJS functions onto the ESM named exports of the builtins.
export function unsafeSync(): void {
  syncBuiltinESMExports();
}
