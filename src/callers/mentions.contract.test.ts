import { enclosing, mentionLines } from "./mentions.ts";
import { type Entity, extract } from "../entities.ts";
import assert from "node:assert/strict";
import { test } from "node:test";

const TS_FILE = "src/store.ts";
const NAME = "git";

async function entitiesOf(text: string): Promise<Entity[]> {
  return (await extract(TS_FILE, text)) ?? [];
}

const STORE = `import { join } from "node:path";
import { readFile } from "node:fs/promises";

const ROOT = "/repo";

export class Store {
  load(name: string): string {
    return join(ROOT, name);
  }
}

export function build(name: string): string {
  return join(ROOT, name);
}
`;

const TIES = `const first = 1, second = 2;
const a = 1, b = {
  x: 1 }, c = 3;
`;

const TRACE = `if (process.env.DEBUG) {
  function trace() {
    console.log("trace");
  }
}
`;

const MULTI_IMPORT = `import {
  join,
  resolve,
} from "node:path";

// the store root
import { readFile } from "node:fs/promises";
`;

const BLANK_BETWEEN = `import { join } from "node:path";

import { readFile } from "node:fs/promises";
`;

const ENTITY_ON_IMPORT_LINE = `import { join } from "node:path";
import { readFile } from "node:fs/promises"; export function read(name: string): Promise<string> {
  return readFile(join(name), "utf8");
}
`;

test("mentionLines counts an import specifier, a call, a member access, a shorthand property and a shorthand destructuring binding", async function () {
  const text = [
    'import { git } from "./git.ts";',
    'const root = git(["rev-parse"]);',
    "const head = repo.git;",
    "const cfg = { git };",
    "const { git } = deps;",
  ].join("\n");
  assert.deepEqual(await mentionLines(TS_FILE, { text, name: NAME }), [1, 2, 3, 4, 5]);
});

test("mentionLines ignores a comment, a string, a template with no substitution, and a longer or differently cased name", async function () {
  const text = [
    "// git status",
    'const label = "git";',
    "const tag = `git`;",
    "const gitRoot = 1;",
    "const Git = 2;",
    "run(git);",
  ].join("\n");
  assert.deepEqual(await mentionLines(TS_FILE, { text, name: NAME }), [6]);
});

test("mentionLines counts a name inside a template literal substitution", async function () {
  const text = 'const label = `git: ${git()}`;';
  assert.deepEqual(await mentionLines(TS_FILE, { text, name: NAME }), [1]);
});

test("mentionLines gives the line the name starts on inside a multi-line expression", async function () {
  const text = ["const out = await run(", '  "status",', "  git,", ");"].join("\n");
  assert.deepEqual(await mentionLines(TS_FILE, { text, name: NAME }), [3]);
});

test("mentionLines lists a line once however often it names the name, in ascending order", async function () {
  const text = ["const pair = [git(), git];", "run(git);", "// nothing", "repo.git.run();"].join("\n");
  assert.deepEqual(await mentionLines(TS_FILE, { text, name: NAME }), [1, 2, 4]);
});

test("mentionLines counts a name in a type position", async function () {
  const text = "let repo: git | undefined;";
  assert.deepEqual(await mentionLines(TS_FILE, { text, name: NAME }), [1]);
});

test("mentionLines is undefined for a file that no grammar covers", async function () {
  const text = "git status\n";
  assert.equal(await mentionLines("README.md", { text, name: NAME }), undefined);
});

test("mentionLines is an empty list for a file that parses and never names the name", async function () {
  const text = 'const root = resolve("/repo");';
  assert.deepEqual(await mentionLines(TS_FILE, { text, name: NAME }), []);
});

test("mentionLines still yields the identifier leaves of text the grammar cannot parse", async function () {
  const text = ["function run( {", "  return git(", ""].join("\n");
  assert.deepEqual(await mentionLines(TS_FILE, { text, name: NAME }), [2]);
});

test("enclosing names the top-level function that holds a line, with its first and last line", async function () {
  const entities = await entitiesOf(STORE);
  assert.deepEqual(enclosing(13, { entities }), { names: ["build"], start: 12, end: 14 });
});

test("enclosing gives a member's line its container's name, with the container's first and last line", async function () {
  const entities = await entitiesOf(STORE);
  assert.deepEqual(enclosing(8, { entities }), { names: ["Store"], start: 6, end: 10 });
});

test("enclosing counts a top-level entity's first and last lines as inside it", async function () {
  const entities = await entitiesOf(STORE);
  assert.deepEqual(enclosing(12, { entities }), { names: ["build"], start: 12, end: 14 });
  assert.deepEqual(enclosing(14, { entities }), { names: ["build"], start: 12, end: 14 });
});

test("enclosing is undefined for a blank line that no top-level entity and no top-level run holds", async function () {
  const entities = await entitiesOf(STORE);
  assert.equal(enclosing(3, { entities }), undefined);
  assert.equal(enclosing(11, { entities }), undefined);
});

test("enclosing lists entities that start on one line in the order entities gives them", async function () {
  const entities = await entitiesOf(TIES);
  assert.deepEqual(enclosing(1, { entities }), { names: ["first", "second"], start: 1, end: 1 });
  assert.deepEqual(enclosing(1, { entities: [...entities].reverse() }), { names: ["second", "first"], start: 1, end: 1 });
});

test("enclosing lists the entities a line falls in by ascending start line, with the least start and the greatest end", async function () {
  const entities = await entitiesOf(TIES);
  assert.deepEqual(enclosing(3, { entities: [...entities].reverse() }), { names: ["b", "c"], start: 2, end: 3 });
});

test("enclosing names a function declared inside a top-level block by its own name", async function () {
  const entities = await entitiesOf(TRACE);
  assert.deepEqual(enclosing(3, { entities }), { names: ["trace"], start: 2, end: 4 });
});

test("enclosing gives a multi-line import one run of top-level lines from its first to its last line", async function () {
  const entities = await entitiesOf(MULTI_IMPORT);
  assert.deepEqual(enclosing(3, { entities }), { names: ["<top-level>"], start: 1, end: 4 });
});

test("enclosing ends a run of top-level lines at a comment line", async function () {
  const entities = await entitiesOf(MULTI_IMPORT);
  assert.deepEqual(enclosing(7, { entities }), { names: ["<top-level>"], start: 7, end: 7 });
});

test("enclosing ends a run of top-level lines at a blank line", async function () {
  const entities = await entitiesOf(BLANK_BETWEEN);
  assert.deepEqual(enclosing(1, { entities }), { names: ["<top-level>"], start: 1, end: 1 });
  assert.deepEqual(enclosing(3, { entities }), { names: ["<top-level>"], start: 3, end: 3 });
});

test("enclosing ends a run of top-level lines at a line that an entity also occupies", async function () {
  const entities = await entitiesOf(ENTITY_ON_IMPORT_LINE);
  assert.deepEqual(enclosing(1, { entities }), { names: ["<top-level>"], start: 1, end: 1 });
  assert.deepEqual(enclosing(2, { entities }), { names: ["read"], start: 2, end: 4 });
});
