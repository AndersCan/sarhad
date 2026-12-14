import { test } from "node:test";
import assert from "node:assert/strict";
import nodeChildProcess from "node:child_process";
import nodeFs from "node:fs";
import nodeFsPromises from "node:fs/promises";
import {
  GUARDED,
  type GuardModules,
  guardUnitTestIO,
  isUnitTestFile,
  unsafeModules,
} from "./guard.ts";

const UNIT = "src/widgets/parse.test.ts";
const E2E = "src/widgets/parse.e2e.test.ts";

// Handwritten fakes: no real fs or child_process is ever passed in.
function fakeModules(): GuardModules {
  return {
    fs: { mkdtempSync: () => "", writeFileSync: () => {}, readFileSync: () => "" },
    fsPromises: { mkdtemp: () => Promise.resolve(""), writeFile: () => Promise.resolve() },
    childProcess: { spawn: () => {}, exec: () => {} },
  };
}

// Calls a value pulled from a module object; fails the test if it is not a function.
function invoke(target: unknown): void {
  if (typeof target !== "function") assert.fail("expected a function");
  target();
}

function countingSync(): { sync: () => void; calls: () => number } {
  let count = 0;
  return { sync: () => { count += 1; }, calls: () => count };
}

test("isUnitTestFile accepts unit test paths and rejects e2e, missing and non-test paths", () => {
  assert.equal(isUnitTestFile(UNIT), true);
  assert.equal(isUnitTestFile(E2E), false);
  assert.equal(isUnitTestFile(undefined), false);
  assert.equal(isUnitTestFile("src/cli.ts"), false);
});

test("guardUnitTestIO replaces guarded functions with stubs that name the call, the file and the e2e escape", () => {
  const modules = fakeModules();
  const { sync } = countingSync();
  assert.equal(guardUnitTestIO(UNIT, { modules, sync }), true);
  assert.throws(() => invoke(modules.fs.writeFileSync), (err: Error) =>
    err.message.includes("fs.writeFileSync") && err.message.includes(UNIT) && err.message.includes("*.e2e.test.ts"));
  assert.throws(() => invoke(modules.fsPromises.writeFile), /fsPromises\.writeFile/);
  assert.throws(() => invoke(modules.childProcess.spawn), /childProcess\.spawn/);
});

test("guardUnitTestIO leaves unguarded names and absent names alone", () => {
  const modules = fakeModules();
  const readFileSync = modules.fs.readFileSync;
  const { sync } = countingSync();
  guardUnitTestIO(UNIT, { modules, sync });
  assert.equal(modules.fs.readFileSync, readFileSync);
  assert.equal("fork" in modules.childProcess, false);
  assert.equal("mkdtemp" in modules.fs, false);
});

test("guardUnitTestIO calls sync exactly once for a unit test file", () => {
  const counter = countingSync();
  guardUnitTestIO(UNIT, { modules: fakeModules(), sync: counter.sync });
  assert.equal(counter.calls(), 1);
});

test("guardUnitTestIO leaves modules untouched for an e2e file", () => {
  const modules = fakeModules();
  const writeFileSync = modules.fs.writeFileSync;
  const counter = countingSync();
  assert.equal(guardUnitTestIO(E2E, { modules, sync: counter.sync }), false);
  assert.equal(modules.fs.writeFileSync, writeFileSync);
  assert.equal(counter.calls(), 0);
});

test("guardUnitTestIO does nothing for undefined or non-test paths", () => {
  for (const file of [undefined, "src/cli.ts"]) {
    const modules = fakeModules();
    const spawn = modules.childProcess.spawn;
    const counter = countingSync();
    assert.equal(guardUnitTestIO(file, { modules, sync: counter.sync }), false);
    assert.equal(modules.childProcess.spawn, spawn);
    assert.equal(counter.calls(), 0);
  }
});

test("GUARDED lists the write and spawn functions the guard must cover", () => {
  const fsNames: readonly string[] = GUARDED.fs;
  const fsPromiseNames: readonly string[] = GUARDED.fsPromises;
  const childNames: readonly string[] = GUARDED.childProcess;
  for (const name of ["mkdtempSync", "writeFileSync", "mkdirSync", "rmSync", "createWriteStream", "truncateSync", "linkSync"]) {
    assert.ok(fsNames.includes(name), name);
  }
  for (const name of ["mkdtemp", "writeFile", "truncate", "link"]) assert.ok(fsPromiseNames.includes(name), name);
  for (const name of ["spawn", "spawnSync", "execFile", "execFileSync", "exec", "execSync", "fork"]) {
    assert.ok(childNames.includes(name), name);
  }
});

test("unsafeModules returns the real default module objects without guarding them", () => {
  const real = unsafeModules();
  assert.strictEqual(real.fs, nodeFs);
  assert.strictEqual(real.fsPromises, nodeFsPromises);
  assert.strictEqual(real.childProcess, nodeChildProcess);
});
