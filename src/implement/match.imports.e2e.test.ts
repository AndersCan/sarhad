// `split implement --match`: a chunk holding a stub shows the imports that stub's file uses beside it.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { tmpdir } from "node:os";

const CLI = fileURLToPath(new URL("../cli.ts", import.meta.url));

function repoWithCart(): string {
  const repo = mkdtempSync(join(tmpdir(), "sarhad-imports-"));
  const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
  spawnSync("git", ["init", "-q", "-b", "main"], { cwd: repo, env });
  mkdirSync(join(repo, "src"));
  const text = [
    'import { add, type Money } from "./money.ts";',
    'import { format } from "./fmt.ts";',
    "",
    "export interface Line {",
    "  price: Money;",
    "  qty: number;",
    "}",
    "",
    "export function total(lines: Line[]): Money {",
    '  throw new Error("skeleton-notimplemented");',
    "}",
    "",
  ].join("\n");
  writeFileSync(join(repo, "src", "cart.ts"), text);
  spawnSync("git", ["add", "-A"], { cwd: repo, env });
  spawnSync("git", ["commit", "-qm", "base"], { cwd: repo, env });
  return repo;
}

/** Every file under `dir`, by path. */
function filesUnder(dir: string): string[] {
  const found: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) found.push(...filesUnder(path));
    else found.push(path);
  }
  return found;
}

test("split implement --match: the chunk holding a stub shows the import it uses, and not the unused one", () => {
  const repo = repoWithCart();
  const out = mkdtempSync(join(tmpdir(), "sarhad-imports-out-"));
  const args = [CLI, "split", "implement", "--match", "skeleton-notimplemented", "--max-tokens", "300", "--out", out];
  spawnSync(process.execPath, args, { cwd: repo, encoding: "utf8", timeout: 60_000 });
  const chunks: string[] = [];
  for (const path of filesUnder(out)) {
    if (!path.endsWith(".md")) continue;
    const body = readFileSync(path, "utf8");
    if (body.includes("total")) chunks.push(body);
  }
  assert.equal(chunks.length >= 1, true, "a chunk holds the total stub");
  const chunk = chunks.join("\n");
  assert.match(chunk, /^import \{ add, type Money \} from "\.\/money\.ts";$/m);
  assert.doesNotMatch(chunk, /import \{ format \}/);
});
