import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { EMPTY_POLICY } from "./tiers.ts";
import { join } from "node:path";
import { reviewUnits } from "./sources.ts";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { tmpdir } from "node:os";

interface GitOptions {
  cwd: string;
  args: string[];
}

function git(options: GitOptions): string {
  const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
  return spawnSync("git", options.args, { cwd: options.cwd, encoding: "utf8", timeout: 60_000, env }).stdout.trim();
}

function repoWith(files: Record<string, string>): string {
  const repo = mkdtempSync(join(tmpdir(), "sarhad-suppress-"));
  git({ cwd: repo, args: ["init", "-q", "-b", "main"] });
  write(repo, files);
  git({ cwd: repo, args: ["add", "-A"] });
  git({ cwd: repo, args: ["commit", "-qm", "base"] });
  return repo;
}

function write(repo: string, files: Record<string, string>): void {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(repo, path, ".."), { recursive: true });
    writeFileSync(join(repo, path), text);
  }
}

test("sarhad#90: a suppression added in g is high when f in the same hunk drops the same comment", async () => {
  const repo = repoWith({ "a.ts": "function f() {\n  // @ts-expect-error\n  return missing();\n}\nfunction g() {\n  return 2;\n}\n" });
  write(repo, { "a.ts": "function f() {\n  return missing();\n}\nfunction g() {\n  // @ts-expect-error\n  return 2;\n}\n" });
  const units = await reviewUnits(repo, { patterns: [], policy: EMPTY_POLICY, base: "HEAD" });
  assert.deepEqual(units.map((unit) => ({ entities: unit.entities, tier: unit.tier, why: unit.why })), [
    { entities: ["f", "g"], tier: "high", why: "g: new suppression" },
  ]);
});

test("sarhad#111: a ts-ignore added in b is high when a in the same hunk drops one", async () => {
  const repo = repoWith({ "a.ts": "function a() {\n  // @ts-ignore\n  return missing();\n}\nfunction b() {\n  return 2;\n}\n" });
  write(repo, { "a.ts": "function a() {\n  return missing();\n}\nfunction b() {\n  // @ts-ignore\n  return 2;\n}\n" });
  const units = await reviewUnits(repo, { patterns: [], policy: EMPTY_POLICY, base: "HEAD" });
  assert.deepEqual(units.map((unit) => ({ entities: unit.entities, tier: unit.tier, why: unit.why })), [
    { entities: ["a", "b"], tier: "high", why: "b: new suppression" },
  ]);
});

test("sarhad#90: moving a suppression inside one entity is not high", async () => {
  const repo = repoWith({ "a.ts": "function f() {\n  // @ts-expect-error\n  return missing();\n}\n" });
  write(repo, { "a.ts": "function f() {\n  return missing();\n  // @ts-expect-error\n}\n" });
  const units = await reviewUnits(repo, { patterns: [], policy: EMPTY_POLICY, base: "HEAD" });
  assert.notEqual(units.length, 0);
  assert.ok(units.every((unit) => unit.tier !== "high"), JSON.stringify(units));
});
