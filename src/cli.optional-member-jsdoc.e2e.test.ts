// Adversarial review: e2e repros for the optional-member hint suppression.
import { after, test } from "node:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { type CheckReport, parseCheckReport } from "./testing/parse-check-report.ts";

const CLI = fileURLToPath(new URL("./cli.ts", import.meta.url));
const dirs: string[] = [];
after(() => { for (const dir of dirs) rmSync(dir, { recursive: true, force: true }); });
function write(dir: string, files: Record<string, string>): void {
  for (const fileName of Object.keys(files)) { mkdirSync(dirname(join(dir, fileName)), { recursive: true }); writeFileSync(join(dir, fileName), files[fileName]); }
}
function cli(args: string[]) { return spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", timeout: 60_000 }); }
interface StartedOptions { use: string }
function started(types: string, options: StartedOptions): string {
  const dir = mkdtempSync(join(tmpdir(), "sarhad-roptional-"));
  dirs.push(dir);
  write(dir, {
    "tsconfig.json": `{ "compilerOptions": { "strict": true, "target": "es2022", "module": "nodenext", "declaration": true, "skipLibCheck": true }, "include": ["src"] }\n`,
    "src/types.ts": types, "src/use.ts": options.use, ".scopes/t.yaml": "src/types.ts: any\n",
  });
  for (const args of [["init", "-q"], ["config", "user.email", "t@x"], ["config", "user.name", "t"], ["add", "-A"], ["commit", "-qm", "base"]]) spawnSync("git", args, { cwd: dir });
  assert.equal(cli(["start", dir]).status, 0);
  return dir;
}
function check(dir: string): CheckReport {
  const result = cli(["check", dir, "--json"]);
  return parseCheckReport(result.stdout);
}

test("review: a JSDoc'd optional member added to a documented interface is not warned about", () => {
  const dir = started("/** Options. */\nexport interface Options {\n  /** A. */\n  a: string;\n}\n", { use: 'import type { Options } from "./types.js";\n\nexport const o: Options = { a: "x" };\n' });
  write(dir, { "src/types.ts": "/** Options. */\nexport interface Options {\n  /** A. */\n  a: string;\n  /** B. */\n  b?: number;\n}\n" });
  const report = check(dir);
  const warningText = report.warnings.join(" | ");
  const apiText = JSON.stringify(report.changes.find((c) => c.path === "Options")?.api);
  assert.ok(!report.warnings.some((w) => w.includes("Options sig changed")), `hint kept for an optional addition: ${warningText} api=${apiText}`);
});

test("review: a quoted optional overload that breaks an implementer keeps the hint", () => {
  const dir = started("export interface Options {\n  f?(x: string): void;\n}\n", { use: 'import type { Options } from "./types.js";\n\nexport class C implements Options { f(x: string): void { void x; } }\n' });
  write(dir, { "src/types.ts": 'export interface Options {\n  f?(x: string): void;\n  "f"?(y: number): void;\n}\n' });
  const report = check(dir);
  const newErrorsText = JSON.stringify(report.newErrors);
  const apiText = JSON.stringify(report.changes.find((c) => c.path === "Options")?.api);
  assert.ok(report.warnings.some((w) => w.includes("Options sig changed")), `hint suppressed; newErrors=${newErrorsText} exit=${report.exit} api=${apiText}`);
});

test("review: an optional member added to an interface that a class implements with a conflicting member keeps the hint", () => {
  const dir = started("export interface Options {\n  a: string;\n}\n", { use: 'import type { Options } from "./types.js";\n\nexport class C implements Options { a = "x"; }\n' });
  write(dir, { "src/types.ts": "export interface Options {\n  a: string;\n  b?: number;\n}\n", "src/use.ts": 'import type { Options } from "./types.js";\n\nexport class C implements Options { a = "x"; b = "not a number"; }\n' });
  const report = check(dir);
  const warningText = report.warnings.join(" | ");
  assert.ok(report.warnings.some((w) => w.includes("Options sig changed")), `hint suppressed for an implementer: ${warningText}`);
});
