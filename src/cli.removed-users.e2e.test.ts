// A changed or removed exported signature names each out-of-scope file with the line numbers that use it, so the user can find every use site.
import { after, test } from "node:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";

const CLI = fileURLToPath(new URL("./cli.ts", import.meta.url));

type Report = { changes: unknown[]; warnings: string[]; exit: number; newErrors: unknown[] };

const dirs: string[] = [];
after(() => { for (const dir of dirs) rmSync(dir, { recursive: true, force: true }); });

const TSCONFIG = `{ "compilerOptions": { "strict": true, "target": "es2022", "module": "nodenext", "declaration": true, "skipLibCheck": true }, "include": ["src"] }\n`;

const FILES: Record<string, string> = {
  "tsconfig.json": TSCONFIG,
  "src/lib.ts": "export function total(a: number): number {\n  return a;\n}\n",
  "src/use.ts": 'import { total } from "./lib.js";\n\nexport const x = total(1);\nexport const y = total(2);\n',
  ".scopes/t.yaml": "src/lib.ts: any\n",
  "README.md": "# notes\n",
};

function write(dir: string, files: Record<string, string>): void {
  for (const file of Object.keys(files)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), files[file]);
  }
}

function cli(args: string[]) {
  return spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", timeout: 60_000 });
}

interface WarningsAfterOptions {
  edit: Record<string, string>;
  setup?: string[][];
}

/** A committed repo holding `files`, with `start` run, then `edit` written over it; returns check's warnings. */
function warningsAfter(files: Record<string, string>, options: WarningsAfterOptions): string[] {
  const setup = options.setup ?? [];
  const dir = mkdtempSync(join(tmpdir(), "sarhad-removed-users-"));
  dirs.push(dir);
  write(dir, files);
  for (const args of [["init", "-q"], ["config", "user.email", "t@x"], ["config", "user.name", "t"], ...setup, ["add", "-A"], ["commit", "-qm", "base"]]) {
    const result = spawnSync("git", args, { cwd: dir, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
  }
  assert.equal(cli(["start", dir]).status, 0);
  write(dir, options.edit);
  const result = cli(["check", dir, "--json"]);
  assert.ok(result.status === 0 || result.status === 1, `check exited ${result.status}: ${result.stderr}`);
  const report: Report = JSON.parse(result.stdout);
  return report.warnings;
}

test("a removed export names each out-of-scope file with every line that uses it", () => {
  const warnings = warningsAfter(FILES, { edit: { "src/lib.ts": "export const other = 1;\n" } });
  const expected = "total sig changed; mentioned outside every scope in src/use.ts:1,3,4";
  assert.ok(warnings.includes(expected), warnings.join("\n"));
});

test("a changed signature names each out-of-scope file with every line that uses it", () => {
  const warnings = warningsAfter(FILES, { edit: { "src/lib.ts": "export function total(a: number, b: number): number {\n  return a + b;\n}\n" } });
  const expected = "total sig changed; mentioned outside every scope in src/use.ts:1,3,4";
  assert.ok(warnings.includes(expected), warnings.join("\n"));
});

test("a multi-line import of a removed export lists its name line and every use line", () => {
  const warnings = warningsAfter({
    "tsconfig.json": TSCONFIG,
    "src/lib.ts": "export function total(a: number): number {\n  return a;\n}\n",
    "src/use.ts": 'import {\n  total,\n} from "./lib.ts";\nexport const q = 0;\nexport const x = total(1);\nexport const w = 0;\nexport const y = total(2);\n',
    ".scopes/t.yaml": "src/lib.ts:\n  edit: [total]\n",
  }, { edit: { "src/lib.ts": "export const other = 1;\n" } });
  assert.ok(warnings.includes("total sig changed; mentioned outside every scope in src/use.ts:2,5,7"), warnings.join("\n"));
});

test("grep.column in the repo config leaves the line numbers unchanged", () => {
  const warnings = warningsAfter({
    "tsconfig.json": TSCONFIG,
    "src/lib.ts": "export function total(a: number): number {\n  return a;\n}\n",
    "src/use.ts": 'import { total } from "./lib.js";\n\nexport const x = total(1);\n',
    ".scopes/t.yaml": "src/lib.ts: any\n",
  }, { edit: { "src/lib.ts": "export const other = 1;\n" }, setup: [["config", "grep.column", "true"]] });
  assert.ok(warnings.includes("total sig changed; mentioned outside every scope in src/use.ts:1,3"), warnings.join("\n"));
});

for (const file of ['src/a"q.ts', "src/b\\s.ts", ":lead.ts"]) {
  test(`a removed export lists the lines that use it in ${file}`, () => {
    const warnings = warningsAfter({
      "tsconfig.json": TSCONFIG,
      "src/lib.ts": "export function total(a: number): number {\n  return a;\n}\n",
      [file]: 'import { total } from "./lib.js";\n\nexport const x = total(1);\n',
      ".scopes/t.yaml": "src/lib.ts: any\n",
    }, { edit: { "src/lib.ts": "export const other = 1;\n" } });
    const expected = `total sig changed; mentioned outside every scope in ${file}:1,3`;
    assert.ok(warnings.includes(expected), warnings.join("\n"));
  });
}

interface HeaderSourceOptions {
  helper: string;
  body: string;
}

/** A header.ts whose title function is `options.helper` and whose header returns `options.body`. */
function headerSource(options: HeaderSourceOptions): string {
  return `export const MARK = "#";\n\nexport function ${options.helper}(line: string): string {\n  return line.slice(MARK.length).trim();\n}\n\nexport function header(line: string) {\n  return ${options.body};\n}\n`;
}

test("the how-it-works WARN line matches check on the example repository", () => {
  const doc = readFileSync(fileURLToPath(new URL("../docs/src/content/docs/how-it-works.mdx", import.meta.url)), "utf8");
  const documented = doc.split("\n").find((line) => line.startsWith("WARN header sig changed"))?.slice("WARN ".length);
  assert.ok(documented);
  const warnings = warningsAfter({
    "tsconfig.json": TSCONFIG,
    "src/header.ts": headerSource({ helper: "titleOf", body: "titleOf(line)" }),
    "src/notes.ts": 'import { header } from "./header.js";\n\nexport const first = header("# Notes");\n',
  }, { edit: { "src/header.ts": headerSource({ helper: "headingText", body: "headingText(line) || null" }) } });
  const printed = warnings.join("\n");
  assert.ok(warnings.includes(documented), `documented: ${documented}\nprinted:\n${printed}`);
});
