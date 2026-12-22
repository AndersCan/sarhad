import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { tmpdir } from "node:os";

const CLI = fileURLToPath(new URL("./cli.ts", import.meta.url));

/** `check` in a repo whose one scope is `scope`, after a new blank src/__init__.py. */
function checkedBlankFile(scope: string) {
  const repo = mkdtempSync(join(tmpdir(), "sarhad-blank-"));
  try {
    mkdirSync(join(repo, "src"));
    mkdirSync(join(repo, ".scopes"));
    writeFileSync(join(repo, ".scopes/fill.yaml"), scope);
    const identity = ["-c", "user.name=t", "-c", "user.email=t@t"];
    spawnSync("git", ["-C", repo, "init", "-q"]);
    spawnSync("git", ["-C", repo, "add", "-A"]);
    spawnSync("git", ["-C", repo, ...identity, "commit", "-qm", "base"]);
    const started = spawnSync(process.execPath, [CLI, "start", repo], { encoding: "utf8" });
    assert.equal(started.status, 0, started.stderr);
    writeFileSync(join(repo, "src/__init__.py"), "");
    return spawnSync(process.execPath, [CLI, "check", repo], { encoding: "utf8" });
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
}

test("a new empty Python file in scope is reported and claimed", () => {
  const checked = checkedBlankFile("src/**: any\n");
  assert.equal(checked.status, 0, checked.stderr);
  assert.match(checked.stdout, /src\/__init__\.py\n\s+\+ <file>/);
});

test("a new empty Python file outside every scope is CREEP", () => {
  const checked = checkedBlankFile("lib/**: any\n");
  assert.equal(checked.status, 1, checked.stderr);
  assert.match(checked.stdout, /<file>.*CREEP/);
});
