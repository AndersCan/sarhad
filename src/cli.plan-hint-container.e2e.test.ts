/**
 * Following a `check` plan hint must not make `sarhad scopes` report an ERROR.
 * A container agent (p, parent of p.c) claims nothing, so check leaves its scopes out of the hint's verification,
 * but `scopes` still pairs the container with the suspect: the hinted edit name collides with the container's.
 */
import { after, test } from "node:test";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";

const CLI = fileURLToPath(new URL("./cli.ts", import.meta.url));
const TSCONFIG = `{ "compilerOptions": { "strict": true, "target": "es2022", "module": "nodenext", "declaration": true, "skipLibCheck": true }, "include": ["src"] }\n`;
const CART = "export interface Line {\n  price: number;\n  qty: number;\n}\n\nexport function total(lines: Line[]): number {\n  return 0;\n}\n";
const OTHER = "export function other(): number {\n  return 1;\n}\n";

const dirs: string[] = [];
after(() => { for (const dir of dirs) rmSync(dir, { recursive: true, force: true }); });

function cli(args: string[]) {
  return spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", timeout: 60_000 });
}

interface RunOptions {
  args: string[];
}

function run(dir: string, options: RunOptions): void {
  const result = spawnSync("git", options.args, { cwd: dir, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
}

function write(dir: string, files: Record<string, string>): void {
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), text);
  }
}

test("a plan hint, followed, leaves `sarhad scopes` without an ERROR", () => {
  const dir = mkdtempSync(join(tmpdir(), "sarhad-review-1-"));
  dirs.push(dir);
  write(dir, { "tsconfig.json": TSCONFIG, "src/cart.ts": CART, "src/other.ts": OTHER });
  for (const args of [["init", "-q"], ["config", "user.email", "t@x"], ["config", "user.name", "t"], ["add", "-A"], ["commit", "-qm", "base"]]) run(dir, { args });
  appendFileSync(join(dir, ".git", "info", "exclude"), ".scopes/\n");
  write(dir, {
    ".scopes/p.yaml": "src/cart.ts: { edit: [Line] }\nsrc/other.ts: { edit: [other] }\n",
    ".scopes/p.c.yaml": "src/other.ts: { edit: [other] }\n",
    ".scopes/fill-cart.yaml": "src/cart.ts: { edit: [total] }\n",
  });
  const before = cli(["scopes", dir]);
  assert.equal(before.status, 0, before.stdout + before.stderr);
  const started = cli(["start", dir]);
  assert.equal(started.status, 0, started.stderr);
  const path = join(dir, "src/cart.ts");
  writeFileSync(path, readFileSync(path, "utf8").replace("qty: number;", "qty: number; note?: string;"));

  const checked = cli(["check", dir, "--json"]);
  const hints: { scopeFile: string; entry: string }[] = JSON.parse(checked.stdout).planHints;
  for (const hint of hints) write(dir, { [`.scopes/${hint.scopeFile}`]: `${hint.entry}\n` });
  const scopes = cli(["scopes", dir]);
  assert.doesNotMatch(scopes.stdout, /^ERROR/m, `hints ${JSON.stringify(hints)} gave:\n${scopes.stdout}`);
});
