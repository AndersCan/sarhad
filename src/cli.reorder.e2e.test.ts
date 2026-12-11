import { after, test } from "node:test";
import { dirname, join } from "node:path";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";

const CLI = fileURLToPath(new URL("./cli.ts", import.meta.url));
const dirs: string[] = [];
after(() => { for (const dir of dirs) rmSync(dir, { recursive: true, force: true }); });

function cli(args: string[]) {
  return spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", timeout: 60_000 });
}

interface GitOutOptions { args: string[] }
function gitOut(dir: string, options: GitOutOptions): string {
  const result = spawnSync("git", ["-C", dir, ...options.args], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

function write(dir: string, files: Record<string, string>): void {
  for (const file of Object.keys(files)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), files[file]);
  }
}

test("swapping two methods of an exported class is not a signature change", () => {
  const dir = mkdtempSync(join(tmpdir(), "sarhad-reorder-"));
  dirs.push(dir);
  write(dir, {
    "tsconfig.json": `{ "compilerOptions": { "strict": true, "module": "nodenext", "allowImportingTsExtensions": true, "noEmit": true }, "include": ["src"] }\n`,
    "src/a.ts": "export class Box { first(): number { return 1; } second(): number { return 2; } third(): number { return 3; } }\n",
    "src/b.ts": 'import { Box } from "./a.ts";\nexport const n = new Box().first();\n',
    ".scopes/agent1.yaml": "src/a.ts: any\n",
  });
  for (const args of [["init", "-q"], ["config", "user.email", "t@x"], ["config", "user.name", "t"], ["add", "-A"], ["commit", "-qm", "base"]]) gitOut(dir, { args });
  const started = cli(["start", dir]);
  assert.equal(started.status, 0, started.stderr || started.stdout);

  write(dir, { "src/a.ts": "export class Box { first(): number { return 1; } third(): number { return 3; } second(): number { return 2; } }\n" });
  const checked = cli(["check", dir]);
  const output = checked.stdout + checked.stderr;
  const boxRows = output.split("\n").filter((l) => /\bBox\b/.test(l) && /\bsig\b/.test(l));
  assert.deepEqual(boxRows, [], output);
  assert.doesNotMatch(output, /WARN Box sig changed/);
  assert.equal(checked.status, 0, output);
});
