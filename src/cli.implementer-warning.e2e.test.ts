/** End-to-end: an optional member added to an interface still warns when a class outside every scope implements it, whatever git config or import form. */
import { after, test } from "node:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";

const CLI = fileURLToPath(new URL("./cli.ts", import.meta.url));
const dirs: string[] = [];
after(() => { for (const dir of dirs) rmSync(dir, { recursive: true, force: true }); });

interface ImplementedOptions {
  /** src/use.ts, which no scope covers. */
  use: string;
  /** Git config set before check, as key and value. */
  config?: [string, string];
}

/** What check prints once the interface `name` in src/types.ts gained an optional member. */
function checkedAfterOptionalMember(name: string, options: ImplementedOptions): string {
  const dir = mkdtempSync(join(tmpdir(), "sarhad-implementer-"));
  dirs.push(dir);
  mkdirSync(join(dir, "src"));
  mkdirSync(join(dir, ".scopes"));
  writeFileSync(join(dir, "tsconfig.json"), '{ "compilerOptions": { "strict": true, "module": "nodenext" }, "include": ["src"] }\n');
  writeFileSync(join(dir, "src/types.ts"), `export interface ${name} {\n  a: string;\n}\n`);
  writeFileSync(join(dir, "src/use.ts"), options.use);
  writeFileSync(join(dir, ".scopes/types.yaml"), "src/types.ts: any\n");
  for (const args of [["init", "-q"], ["config", "user.email", "t@x"], ["config", "user.name", "t"], ["add", "-A"], ["commit", "-qm", "base"]]) spawnSync("git", args, { cwd: dir });
  if (options.config) spawnSync("git", ["config", ...options.config], { cwd: dir });
  const started = spawnSync(process.execPath, [CLI, "start", dir], { encoding: "utf8" });
  assert.equal(started.status, 0, started.stderr);
  writeFileSync(join(dir, "src/types.ts"), `export interface ${name} {\n  a: string;\n  b?: number;\n}\n`);
  return spawnSync(process.execPath, [CLI, "check", dir], { encoding: "utf8" }).stdout;
}

const PLAIN = 'import type { Options } from "./types.js";\n\nexport class Cart implements Options { a = "x"; }\n';

test("a class that implements the interface through an import alias keeps the warning", () => {
  const use = 'import type { Options as O } from "./types.js";\n\nexport class Cart implements O { a = "x"; }\n';
  assert.match(checkedAfterOptionalMember("Options", { use }), /WARN Options sig changed; mentioned outside every scope in src\/use\.ts:1\n/);
});

test("a class that implements an interface named with a leading $ keeps the warning", () => {
  const use = PLAIN.replaceAll("Options", "$Options");
  assert.match(checkedAfterOptionalMember("$Options", { use }), /WARN \$Options sig changed; .*src\/use\.ts:1,3\n/);
});

for (const config of [["color.grep", "always"], ["submodule.recurse", "true"]] satisfies [string, string][]) {
  const setting = config.join("=");
  test(`under ${setting} an implemented interface keeps the warning`, () => {
    assert.match(checkedAfterOptionalMember("Options", { use: PLAIN, config }), /WARN Options sig changed; .*src\/use\.ts:1,3\n/);
  });
}
