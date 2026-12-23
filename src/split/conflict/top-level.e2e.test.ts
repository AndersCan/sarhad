// A real merge conflict in top-level code: the scopes `split conflict` writes, then `scopes`, `start`, a resolution and `check`.
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { tmpdir } from "node:os";

const CLI = fileURLToPath(new URL("../../cli.ts", import.meta.url));
const ENV = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };

interface RunOptions {
  repo: string;
}

function git(args: string[], options: RunOptions): void {
  spawnSync("git", args, { cwd: options.repo, encoding: "utf8", env: ENV, timeout: 60_000 });
}

function sarhad(args: string[], options: RunOptions) {
  return spawnSync(process.execPath, [CLI, ...args], { cwd: options.repo, encoding: "utf8", timeout: 60_000 });
}

interface Sides {
  base: string;
  main: string;
  feature: string;
}

/** A repo mid-merge of feature into main, with app.ts in conflict. */
function midMerge(sides: Sides): string {
  const repo = mkdtempSync(join(tmpdir(), "sarhad-top-level-"));
  function commit(text: string): void {
    writeFileSync(join(repo, "app.ts"), text);
    git(["add", "-A"], { repo });
    git(["commit", "-qm", "change"], { repo });
  }
  git(["init", "-q", "-b", "main"], { repo });
  commit(sides.base);
  git(["checkout", "-qb", "feature"], { repo });
  commit(sides.feature);
  git(["checkout", "-q", "main"], { repo });
  commit(sides.main);
  git(["merge", "feature"], { repo });
  assert.match(readFileSync(join(repo, "app.ts"), "utf8"), /^<{7} /m);
  return repo;
}

interface StartOptions extends RunOptions {
  maxTokens: number;
}

interface Started {
  /** Each chunk's scope file text, in chunk order. */
  scopes: string[];
  stdout: string;
}

/** Splits, copies every chunk's scope into .scopes, and passes `scopes` and `start`. */
function startFromChunks(options: StartOptions): Started {
  const { repo, maxTokens } = options;
  const split = sarhad(["split", "conflict", ".", "--max-tokens", String(maxTokens), "--out", ".git/chunks"], { repo });
  assert.equal(split.status, 0, split.stderr);
  mkdirSync(join(repo, ".scopes"));
  const written = readdirSync(join(repo, ".git/chunks")).sort();
  const names = written.filter((name) => name.endsWith(".yaml"));
  for (const name of names) copyFileSync(join(repo, ".git/chunks", name), join(repo, ".scopes", name));
  const scopes = sarhad(["scopes", "."], { repo });
  assert.equal(scopes.status, 0, scopes.stdout);
  const start = sarhad(["start", "."], { repo });
  assert.equal(start.status, 0, start.stderr);
  return { scopes: names.map((name) => readFileSync(join(repo, ".scopes", name), "utf8")), stdout: split.stdout };
}

interface ResolveOptions extends RunOptions {
  text: string;
}

function checkResolved(options: ResolveOptions) {
  writeFileSync(join(options.repo, "app.ts"), options.text);
  return sarhad(["check", "."], { repo: options.repo });
}

const KEEP = "export function keep(): number {\n  return 1;\n}\n";
const FAR_TOO = "\nexport function later(): number {\n  return 2;\n}\n\nexport function last(): number {\n  return 3;\n}\n\n";
const FAR = "\nexport function near(): number {\n  return 2;\n}\n\nexport function middle(): number {\n  return 3;\n}\n\n";

test("a conflict in a top-level statement: the chunk may resolve it, and an edit to an unrelated function is CREEP", () => {
  const texts = ["one", "two", "three"].map((word) => `${KEEP}\nconsole.log("${word}");\n`);
  const repo = midMerge({ base: texts[0], main: texts[1], feature: texts[2] });
  assert.deepEqual(startFromChunks({ repo, maxTokens: 8000 }).scopes, ['app.ts: { edit: ["<top-level>"] }\n']);
  const merged = `${KEEP}\nconsole.log("two and three");\n`;
  const resolved = checkResolved({ repo, text: merged });
  assert.equal(resolved.status, 0, resolved.stdout);
  const strayed = checkResolved({ repo, text: merged.replace("return 1;", "return 9;") });
  assert.equal(strayed.status, 1);
  assert.match(strayed.stdout, /keep .*CREEP/);
});

test("a conflict spanning a statement and a function names both", () => {
  const texts = [1, 2, 3].map((count) => `${KEEP}\nconsole.log(${count});\nexport function run(): number {\n  return ${count};\n}\n`);
  const repo = midMerge({ base: texts[0], main: texts[1], feature: texts[2] });
  assert.deepEqual(startFromChunks({ repo, maxTokens: 8000 }).scopes, ['app.ts: { edit: [run, "<top-level>"] }\n']);
  const resolved = checkResolved({ repo, text: texts[1].replace("return 2;", "return 3;") });
  assert.equal(resolved.status, 0, resolved.stdout);
  assert.equal(checkResolved({ repo, text: texts[1].replace("return 1;", "return 9;") }).status, 1);
});

test("two top-level conflicts over the budget stay in one chunk, and a function's conflict between them goes to another", () => {
  const texts = [1, 2, 3].map((count) => `console.log("first", ${count});\n${FAR}export function run(): number {\n  return ${count};\n}\n${FAR_TOO}console.log("second", ${count});\n`);
  const repo = midMerge({ base: texts[0], main: texts[1], feature: texts[2] });
  const { scopes, stdout } = startFromChunks({ repo, maxTokens: 320 });
  assert.deepEqual(scopes, ['app.ts: { edit: ["<top-level>"], add: true }\n', "app.ts: { edit: [run], add: true }\n"]);
  assert.match(stdout, /WARN chunk 1 is ~\d+ tokens, over --max-tokens 320/);
  const resolved = checkResolved({ repo, text: texts[2] });
  assert.equal(resolved.status, 0, resolved.stdout);
});

test("a one-line declaration whose markers read as statements gets the name, as check needs it", () => {
  const texts = [1, 2, 3].map((count) => `export const limit = ${count};\n${KEEP}`);
  const repo = midMerge({ base: texts[0], main: texts[1], feature: texts[2] });
  assert.deepEqual(startFromChunks({ repo, maxTokens: 8000 }).scopes, ['app.ts: { edit: [limit, "<top-level>"], add: true }\n']);
  assert.equal(checkResolved({ repo, text: texts[2] }).status, 0);
});

test("a conflict inside a function, or inside an import's braces, does not get the name, and its resolution passes check", () => {
  const inFunction = [1, 2, 3].map((count) => `export function run(): number {\n  return ${count};\n}\n`);
  const inImport = ["a", "b", "c"].map((name) => `import {\n  ${name},\n  z,\n} from "./x";\n${KEEP}`);
  const written = [inFunction, inImport].map((texts) => {
    const repo = midMerge({ base: texts[0], main: texts[1], feature: texts[2] });
    const { scopes } = startFromChunks({ repo, maxTokens: 8000 });
    return { scopes, status: checkResolved({ repo, text: texts[2] }).status };
  });
  assert.deepEqual(written, [{ scopes: ["app.ts: { edit: [run] }\n"], status: 0 }, { scopes: ["app.ts: append\n"], status: 0 }]);
});

test("each side added a function: add: true still lets the chunk keep both", () => {
  const added = ["fromMain", "fromFeature"].map((name) => `\nexport function ${name}(): number {\n  return 2;\n}\n`);
  const repo = midMerge({ base: KEEP, main: KEEP + added[0], feature: KEEP + added[1] });
  assert.deepEqual(startFromChunks({ repo, maxTokens: 8000 }).scopes, ["app.ts: { edit: [fromFeature, fromMain], add: true }\n"]);
  assert.equal(checkResolved({ repo, text: KEEP + added.join("") }).status, 0);
});

test("a conflict in the comment above a function names the function, which check reads otherwise below a marker", () => {
  const texts = ["one", "two", "three"].map((word) => `${FAR}/** ${word} */\n${KEEP}`);
  const repo = midMerge({ base: texts[0], main: texts[1], feature: texts[2] });
  assert.deepEqual(startFromChunks({ repo, maxTokens: 8000 }).scopes, ['app.ts: { edit: [keep, "<top-level>"] }\n']);
  const resolved = checkResolved({ repo, text: texts[2] });
  assert.equal(resolved.status, 0, resolved.stdout);
  const strayed = checkResolved({ repo, text: texts[2].replace("return 2;", "return 9;") });
  assert.match(strayed.stdout, /near .*CREEP/);
});

test("a block that cuts a function's first line from its closing brace names the functions check reads inside it, and no edit to them", () => {
  const texts = [1, 2, 3].map((count) => `console.log(${count});\nexport function run(): number {\n  return ${count};\n}\n${FAR}`);
  const repo = midMerge({ base: texts[0], main: texts[1], feature: texts[2] });
  assert.deepEqual(startFromChunks({ repo, maxTokens: 8000 }).scopes, ['app.ts: { edit: [run, near, middle, "<top-level>"] }\n']);
  const resolved = checkResolved({ repo, text: texts[1] });
  assert.equal(resolved.status, 0, resolved.stdout);
  const strayed = checkResolved({ repo, text: texts[1].replace("return 2;\n}\n\nexport function middle", "return 9;\n}\n\nexport function middle") });
  assert.equal(strayed.status, 1);
  assert.match(strayed.stdout, /near .*CREEP/);
});
