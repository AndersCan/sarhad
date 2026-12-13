// A root tsconfig.json with references and no sources of its own: start and check say its referenced projects were not checked.
import { after, test } from "node:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { solutionWarning } from "./plugins/typescript.ts";

const CLI = fileURLToPath(new URL("./cli.ts", import.meta.url));
const dirs: string[] = [];
after(() => { for (const dir of dirs) rmSync(dir, { recursive: true, force: true }); });

const WARN = "WARN tsconfig.json is solution-style; the referenced projects were not type-checked: packages/core, packages/ui";

test("a solution-style root tsconfig gets the WARN line, with its references listed", () => {
  const dir = "/unused";
  const text = `{
    // only references
    "files": [], // no sources
    "references": [{ "path": "packages/core" }, { "path": "packages/ui", }],
  }`;
  assert.equal(solutionWarning({ dir, read: () => text }), WARN);
});

test("a root tsconfig with its own sources or no references gets no WARN line", () => {
  const dir = "/unused";
  const withSources = `{ "files": ["a.ts"], "references": [{ "path": "packages/core" }] }`;
  const noReferences = `{ "files": [] }`;
  const unparseable = `{ "files": [`;
  const emptyFilesWithInclude = `{ "files": [], "include": ["src"], "references": [{ "path": "packages/core" }] }`;
  const defaultInclude = `{ "references": [{ "path": "packages/core" }] }`;
  assert.equal(solutionWarning({ dir, read: () => emptyFilesWithInclude }), undefined);
  assert.equal(solutionWarning({ dir, read: () => defaultInclude }), undefined);
  assert.equal(solutionWarning({ dir, read: () => withSources }), undefined);
  assert.equal(solutionWarning({ dir, read: () => noReferences }), undefined);
  assert.equal(solutionWarning({ dir, read: () => unparseable }), undefined);
});

test("start and check each print the WARN line once and still run", () => {
  const dir = mkdtempSync(join(tmpdir(), "sarhad-solution-config-"));
  dirs.push(dir);
  writeFileSync(join(dir, "tsconfig.json"), `{ "files": [], "references": [{ "path": "packages/core" }, { "path": "packages/ui" }] }\n`);
  mkdirSync(join(dir, "packages/core/src"), { recursive: true });
  mkdirSync(join(dir, "packages/ui/src"), { recursive: true });
  writeFileSync(join(dir, "packages/core/src/index.ts"), "export function a(x: number): number { return x }\n");
  for (const args of [["init", "-q"], ["add", "-A"], ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "base"]]) {
    const result = spawnSync("git", ["-C", dir, ...args], { encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
  }
  const options = { encoding: "utf8" as const, cwd: dir, timeout: 60_000 };
  const started = spawnSync(process.execPath, [CLI, "start", dir], options);
  assert.equal(started.status, 0, started.stderr);
  assert.equal(started.stderr.split("\n").filter((line) => line.startsWith("WARN tsconfig.json")).length, 1);
  assert.equal(started.stderr.split("\n").filter((line) => line === WARN).length, 1);
  const checked = spawnSync(process.execPath, [CLI, "check", dir], options);
  assert.equal(checked.stderr.split("\n").filter((line) => line === WARN).length, 1);
  assert.match(checked.stdout, /tsc: \+0 errors/);
});
