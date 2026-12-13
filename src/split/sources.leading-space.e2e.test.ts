import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { tmpdir } from "node:os";

const CLI = fileURLToPath(new URL("../cli.ts", import.meta.url));

interface JsonReport { chunks: { units: { file: string }[] }[] }
interface GitOptions { cwd: string; args: string[] }

function isJsonReport(value: unknown): value is JsonReport {
  return typeof value === "object" && value !== null && "chunks" in value && Array.isArray(value.chunks);
}

function git(options: GitOptions): void {
  const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
  spawnSync("git", options.args, { cwd: options.cwd, encoding: "utf8", timeout: 60_000, env });
}

test("split implement keeps a tracked file whose name starts with a space", () => {
  const dir = mkdtempSync(join(tmpdir(), "split-impl-leading-space-"));
  try {
    git({ cwd: dir, args: ["init", "-q", "-b", "main"] });
    writeFileSync(join(dir, " a.ts"), "export const a = 1;\n");
    writeFileSync(join(dir, "b.ts"), "export const b = 2;\n");
    git({ cwd: dir, args: ["add", "-A"] });
    git({ cwd: dir, args: ["commit", "-qm", "base"] });
    const run = spawnSync(process.execPath, [CLI, "split", "implement", "--max-tokens", "2000", "--json"], { encoding: "utf8", cwd: dir, timeout: 60_000 });
    assert.equal(run.status, 0, run.stderr);
    const report = JSON.parse(run.stdout);
    assert.ok(isJsonReport(report));
    const files = report.chunks.flatMap((chunk) => chunk.units.map((unit) => unit.file));
    assert.ok(files.includes(" a.ts"), `expected " a.ts" among units, got ${JSON.stringify(files)}`);
    assert.ok(files.includes("b.ts"), `expected "b.ts" among units, got ${JSON.stringify(files)}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
