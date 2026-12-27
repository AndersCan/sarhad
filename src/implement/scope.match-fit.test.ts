import { test } from "node:test";
import assert from "node:assert/strict";
import type { Chunk, Unit } from "../split/pack.ts";
import { chunkScope } from "./scope.ts";

/** Hand-built fixtures for the --match rules of chunkScope (own and capitalised patterns, test file rules); nothing is mocked. */

interface UnitOptions {
  entities: string[];
  line?: number;
}

interface ChunkOptions {
  units: Unit[];
}

function unit(file: string, options: UnitOptions): Unit {
  const rows = options.line === undefined ? [{ text: "-removed" }] : [{ text: "+added", line: options.line }];
  return { file, rows, tokens: 10, entities: options.entities };
}

function chunk(id: number, options: ChunkOptions): Chunk {
  return { id, tokens: 10 * options.units.length, units: options.units };
}

test("chunkScope match: a lower-case entity yields its own and its capitalised add pattern", () => {
  const first = chunk(1, { units: [unit("src/plan.ts", { entities: ["planTree"], line: 1 })] });
  const second = chunk(2, { units: [unit("src/plan.ts", { entities: ["other"], line: 2 })] });
  assert.deepEqual(chunkScope(first, { chunks: [first, second], match: true }), {
    "src/plan.ts": { edit: ["planTree"], add: ["planTree*", "PlanTree*"] },
    "src/plan.test.ts": "any",
  });
});

test("chunkScope match: own patterns over the whole file are handed out before capitalised ones", () => {
  const first = chunk(1, { units: [unit("src/a.ts", { entities: ["cart"], line: 1 })] });
  const second = chunk(2, { units: [unit("src/a.ts", { entities: ["Cart"], line: 2 })] });
  const chunks = [first, second];
  assert.deepEqual(chunkScope(first, { chunks, match: true }), {
    "src/a.ts": { edit: ["cart"], add: ["cart*"] },
    "src/a.test.ts": "any",
  });
  assert.deepEqual(chunkScope(second, { chunks, match: true }), {
    "src/a.ts": { edit: ["Cart"], add: ["Cart*"] },
    "src/a.cart.test.ts": "any",
  });
});

test("chunkScope match: the file's first chunk gets <stem>.test.<ext>, another its first entity's test name, append when repoFiles has it", () => {
  const first = chunk(1, { units: [unit("src/a.ts", { entities: ["one"], line: 1 })] });
  const second = chunk(2, { units: [unit("src/a.ts", { entities: ["two"], line: 2 })] });
  const chunks = [first, second];
  const repoFiles = new Set(["src/a.test.ts"]);
  assert.deepEqual(chunkScope(first, { chunks, match: true, repoFiles }), {
    "src/a.ts": { edit: ["one"], add: ["one*", "One*"] },
    "src/a.test.ts": "append",
  });
  assert.deepEqual(chunkScope(second, { chunks, match: true, repoFiles }), {
    "src/a.ts": { edit: ["two"], add: ["two*", "Two*"] },
    "src/a.two.test.ts": "any",
  });
});

test("chunkScope match: a non-first chunk that owns only a repeated name gets no test rule: the file named after it may be another chunk's", () => {
  const first = chunk(1, { units: [unit("src/a.ts", { entities: ["one"], line: 1 })] });
  const second = chunk(2, { units: [unit("src/a.ts", { entities: ["two"], line: 2 })] });
  const third = chunk(3, { units: [unit("src/a.ts", { entities: ["two#2"], line: 3 })] });
  const chunks = [first, second, third];
  assert.deepEqual(chunkScope(second, { chunks, match: true }), {
    "src/a.ts": { edit: ["two"], add: ["two*", "Two*"] },
    "src/a.two.test.ts": "any",
  });
  assert.deepEqual(chunkScope(third, { chunks, match: true }), { "src/a.ts": { edit: ["two#2"] } });
});

test("chunkScope match: a test file or .spec. file gets no test rule of its own", () => {
  const first = chunk(1, {
    units: [
      unit("src/a.test.ts", { entities: ["one"], line: 1 }),
      unit("src/a.spec.ts", { entities: ["x"], line: 1 }),
    ],
  });
  const second = chunk(2, {
    units: [
      unit("src/a.test.ts", { entities: ["two"], line: 2 }),
      unit("src/a.spec.ts", { entities: ["y"], line: 2 }),
    ],
  });
  assert.deepEqual(chunkScope(first, { chunks: [first, second], match: true }), {
    "src/a.test.ts": { edit: ["one"], add: ["one*", "One*"] },
    "src/a.spec.ts": { edit: ["x"], add: ["x*", "X*"] },
  });
});

test("chunkScope match: another extension, a name with *, ? or whitespace gets no test rule", () => {
  const first = chunk(1, {
    units: [
      unit("src/tool.py", { entities: ["one"], line: 1 }),
      unit("src/a*.ts", { entities: ["x"], line: 1 }),
      unit("src/a b.ts", { entities: ["y"], line: 1 }),
    ],
  });
  const second = chunk(2, {
    units: [
      unit("src/tool.py", { entities: ["two"], line: 2 }),
      unit("src/a*.ts", { entities: ["p"], line: 2 }),
      unit("src/a b.ts", { entities: ["q"], line: 2 }),
    ],
  });
  assert.deepEqual(chunkScope(first, { chunks: [first, second], match: true }), {
    "src/tool.py": { edit: ["one"], add: ["one*", "One*"] },
    "src/a*.ts": { edit: ["x"], add: ["x*", "X*"] },
    "src/a b.ts": { edit: ["y"], add: ["y*", "Y*"] },
  });
});

test("chunkScope match: no test rule when this run splits the test file itself", () => {
  const first = chunk(1, { units: [unit("src/a.ts", { entities: ["one"], line: 1 })] });
  const second = chunk(2, { units: [unit("src/a.test.ts", { entities: ["two"], line: 2 })] });
  assert.deepEqual(chunkScope(first, { chunks: [first, second], match: true }), {
    "src/a.ts": { edit: ["one"], add: ["one*", "One*"] },
  });
});

test("chunkScope match: src/plan.imports.test.ts is not a test rule when src/plan.imports.ts is in repoFiles", () => {
  const first = chunk(1, { units: [unit("src/plan.ts", { entities: ["one"], line: 1 })] });
  const second = chunk(2, { units: [unit("src/plan.ts", { entities: ["imports"], line: 2 })] });
  const chunks = [first, second];
  assert.deepEqual(chunkScope(second, { chunks, match: true, repoFiles: new Set(["src/plan.imports.ts"]) }), {
    "src/plan.ts": { edit: ["imports"], add: ["imports*", "Imports*"] },
  });
  assert.deepEqual(chunkScope(second, { chunks, match: true, repoFiles: new Set() }), {
    "src/plan.ts": { edit: ["imports"], add: ["imports*", "Imports*"] },
    "src/plan.imports.test.ts": "any",
  });
});

test("chunkScope match: a chunk whose units only repeat another chunk's entity gets no rule and no test rule", () => {
  const first = chunk(1, { units: [unit("src/a.ts", { entities: ["one"], line: 1 })] });
  const second = chunk(2, { units: [unit("src/a.ts", { entities: ["one"], line: 2 })] });
  const chunks = [first, second];
  assert.deepEqual(chunkScope(second, { chunks, match: true }), {});
  assert.deepEqual(chunkScope(first, { chunks, match: true }), {
    "src/a.ts": { edit: ["one"], add: ["one*", "One*"] },
    "src/a.test.ts": "any",
  });
});

test("chunkScope without match: two-chunk and one-chunk files keep the literal scopes, with no test rule", () => {
  const first = chunk(1, { units: [unit("src/a.ts", { entities: ["one"], line: 1 })] });
  const second = chunk(2, { units: [unit("src/a.ts", { entities: ["two"], line: 2 })] });
  const solo = chunk(3, { units: [unit("src/b.ts", { entities: ["g"], line: 1 })] });
  const chunks = [first, second, solo];
  assert.deepEqual(chunkScope(first, { chunks }), { "src/a.ts": { edit: ["one"], add: true } });
  assert.deepEqual(chunkScope(second, { chunks }), { "src/a.ts": { edit: ["two"], add: ["two*"] } });
  assert.deepEqual(chunkScope(solo, { chunks }), { "src/b.ts": "any" });
});

test("chunkScope match: a later chunk's test file has its entity's name in kebab-case, and of two names that read the same the first has it", () => {
  const first = chunk(1, { units: [unit("src/a.ts", { entities: ["one"], line: 1 })] });
  const second = chunk(2, { units: [unit("src/a.ts", { entities: ["parseURLPath"], line: 2 })] });
  const third = chunk(3, { units: [unit("src/a.ts", { entities: ["planTree"], line: 3 })] });
  const fourth = chunk(4, { units: [unit("src/a.ts", { entities: ["PlanTree"], line: 4 })] });
  const chunks = [first, second, third, fourth];
  const testFiles = chunks.map((each) => Object.keys(chunkScope(each, { chunks, match: true })).filter((file) => file.includes(".test.")));
  assert.deepEqual(testFiles, [["src/a.test.ts"], ["src/a.parse-url-path.test.ts"], ["src/a.plan-tree.test.ts"], []]);
});
