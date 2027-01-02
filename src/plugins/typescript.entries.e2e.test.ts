import assert from "node:assert/strict";
import { after, test } from "node:test";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { tmpdir } from "node:os";
import { stateDir } from "../git.ts";
import { type EntryIo, readEntries } from "./typescript.ts";

/** Package entry exports, read through the CLI: `start` writes them to the base's tsc cache. */
const CLI = fileURLToPath(new URL("../cli.ts", import.meta.url));
const dirs: string[] = [];
after(() => { for (const dir of dirs) rmSync(dir, { recursive: true, force: true }); });

interface WriteOptions {
  file: string;
  text: string;
}

function write(dir: string, options: WriteOptions): void {
  const { file, text } = options;
  mkdirSync(dirname(join(dir, file)), { recursive: true });
  writeFileSync(join(dir, file), text);
}

/** A git repo with a root tsconfig.json that includes `src` and `packages`, plus the given files. */
function project(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "sarhad-entries-"));
  dirs.push(dir);
  write(dir, { file: "tsconfig.json", text: JSON.stringify({ compilerOptions: { strict: true, module: "ESNext", moduleResolution: "Bundler", noEmit: true }, include: ["src", "packages"] }) });
  write(dir, { file: ".scopes/a.yaml", text: "\"**\": any\n" });
  for (const [file, text] of Object.entries(files)) write(dir, { file, text });
  for (const args of [["init", "-q"], ["add", "-A"], ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "base"]]) {
    const result = spawnSync("git", ["-C", dir, ...args], { encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
  }
  return dir;
}

/** The entries `start` wrote to the cache, or none when no cache holds them. */
function cachedEntries(dir: string): { id: string; file: string; names: { name: string; file?: string; path?: string }[] }[] {
  const state = stateDir(dir);
  const listed = readdirSync(state, { recursive: true }).map(String);
  const found: string[] = [];
  for (const name of listed) {
    if (name.endsWith("tsc.root-paths.json")) found.push(name);
  }
  for (const name of found) {
    const parsed = JSON.parse(readFileSync(join(state, name), "utf8"));
    if (Array.isArray(parsed.entries) && parsed.entries.length > 0) return parsed.entries;
  }
  return [];
}

function startIn(dir: string): void {
  const started = spawnSync(process.execPath, [CLI, "start", dir], { encoding: "utf8", cwd: dir, timeout: 120_000 });
  assert.equal(started.status, 0, started.stderr);
}

test("export *, a renamed re-export and a type-only re-export are read with their declarations", () => {
  const dir = project({
    "package.json": JSON.stringify({ name: "pkg", exports: { ".": "./dist/index.js" } }),
    "src/index.ts": "export * from \"./a.ts\";\nexport { b as renamed } from \"./b.ts\";\nexport type { C } from \"./c.ts\";\n",
    "src/a.ts": "export const a = 1;\n",
    "src/b.ts": "export const b = 2;\n",
    "src/c.ts": "export interface C { x: number }\n",
  });
  startIn(dir);
  const pkg = cachedEntries(dir).find((entry) => entry.id === "pkg");
  assert.deepEqual(pkg?.names, [
    { name: "C", file: "src/c.ts", path: "C" },
    { name: "a", file: "src/a.ts", path: "a" },
    { name: "renamed", file: "src/b.ts", path: "b" },
  ]);
  assert.equal(pkg?.file, "src/index.ts");
});

test("a package in a subfolder gets its id, file and names relative to the repo root", () => {
  const dir = project({
    "packages/sub/package.json": JSON.stringify({ name: "sub", exports: { "./tools": "./dist/tools.js" } }),
    "packages/sub/src/tools.ts": "export function tool(): number { return 1 }\n",
  });
  startIn(dir);
  const sub = cachedEntries(dir).find((entry) => entry.id === "sub/tools");
  assert.equal(sub?.file, "packages/sub/src/tools.ts");
  assert.deepEqual(sub?.names, [{ name: "tool", file: "packages/sub/src/tools.ts", path: "tool" }]);
});

/** The spawn result of a child killed by SIGKILL: no status, no stdout. */
function killedChild(): SpawnSyncReturns<string> {
  return { pid: 0, output: [null, "", ""], stdout: "", stderr: "", status: null, signal: "SIGKILL" };
}

test("a killed compiler child skips every entry with a reason and keeps no exports", () => {
  const manifest = JSON.stringify({ name: "pkg", main: "./src/index.ts" });
  const io: EntryIo = {
    listFiles: () => ["package.json"],
    isFile: () => true,
    readManifest: () => manifest,
    runChild: () => killedChild(),
  };
  const result = readEntries({ dir: "/nonexistent-root", io });
  assert.deepEqual(result.entries, []);
  assert.deepEqual(result.skippedEntries, [{ id: "pkg", reason: "compiler API failed" }]);
});
