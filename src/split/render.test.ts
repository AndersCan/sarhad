import { test } from "node:test";
import assert from "node:assert/strict";
import { parse } from "yaml";
import type { Chunk, Unit } from "./pack.ts";
import {
  chunkFileName, chunkScope, renderChunk, renderText, scopeYaml, splitEntityWarnings, type SplitResult,
} from "./render.ts";
import type { ScopeRule } from "./render.ts";

function unit(overrides: Partial<Unit> & { file: string }): Unit {
  return {
    rows: [{ text: "+const x = 1;", line: 1 }],
    tokens: 10,
    entities: ["f"],
    ...overrides,
  };
}

function chunk(id: number, units: Unit[], extra: Partial<Chunk> = {}): Chunk {
  return { id, tokens: units.reduce((total, u) => total + u.tokens, 0), units, ...extra };
}

function resultOf(chunks: Chunk[], extra: Partial<SplitResult> = {}): SplitResult {
  return { mode: "review", maxTokens: 1000, notes: {}, chunks, warnings: [], ...extra };
}

test("chunkScope: a file held only by this chunk is any", () => {
  const a = chunk(1, [unit({ file: "src/a.ts" })]);
  const b = chunk(2, [unit({ file: "src/b.ts" })]);
  assert.deepEqual(chunkScope(a, { chunks: [a, b] }), { "src/a.ts": "any" });
});

test("chunkScope: a file spread over two chunks gives the first add and edit, the second edit only", () => {
  const first = chunk(1, [unit({ file: "src/a.ts", entities: ["one"] })]);
  const second = chunk(2, [unit({ file: "src/a.ts", entities: ["two"] })]);
  const chunks = [first, second];
  assert.deepEqual(chunkScope(first, { chunks }), { "src/a.ts": { edit: ["one"], add: true } });
  assert.deepEqual(chunkScope(second, { chunks }), { "src/a.ts": { edit: ["two"] } });
});

test("chunkScope: an entity whose part index is 2 is not in an edit list", () => {
  const first = chunk(1, [unit({ file: "src/a.ts", entities: ["big"], part: { index: 1, count: 2 } })]);
  const second = chunk(2, [unit({ file: "src/a.ts", entities: ["big"], part: { index: 2, count: 2 } })]);
  const scope = chunkScope(second, { chunks: [first, second] });
  assert.equal(JSON.stringify(scope).includes('"edit"'), false);
  const firstScope = chunkScope(first, { chunks: [first, second] });
  assert.deepEqual(firstScope, { "src/a.ts": { edit: ["big"], add: true } });
});

test("chunkScope: edit goes to the chunk whose part shows the entity, not the one holding only the lines before it", () => {
  const header = chunk(1, [unit({ file: "src/a.ts", entities: [], rows: [{ text: "// license", line: 1 }], part: { index: 1, count: 2 } })]);
  const body = chunk(2, [unit({ file: "src/a.ts", entities: ["calc"], rows: [{ text: "function calc() {}", line: 20 }], part: { index: 2, count: 2 } })]);
  const chunks = [header, body];
  assert.deepEqual(chunkScope(header, { chunks }), { "src/a.ts": { edit: [], add: true } });
  assert.deepEqual(chunkScope(body, { chunks }), { "src/a.ts": { edit: ["calc"] } });
});

test("chunkScope: add goes to the chunk with the file's first lines when a later run sits in an earlier chunk", () => {
  const late = chunk(1, [unit({ file: "src/a.ts", entities: ["two"], rows: [{ text: "two", line: 9 }] })]);
  const early = chunk(2, [unit({ file: "src/a.ts", entities: ["one"], rows: [{ text: "one", line: 1 }] })]);
  const chunks = [late, early];
  assert.deepEqual(chunkScope(early, { chunks }), { "src/a.ts": { edit: ["one"], add: true } });
  assert.deepEqual(chunkScope(late, { chunks }), { "src/a.ts": { edit: ["two"] } });
});

test("chunkScope: a file with no entities spread over chunks is any for the chunk with its first lines only", () => {
  const first = chunk(1, [unit({ file: "NOTES.md", entities: [], rows: [{ text: "one", line: 1 }], part: { index: 1, count: 2 } })]);
  const second = chunk(2, [unit({ file: "NOTES.md", entities: [], rows: [{ text: "two", line: 2 }], part: { index: 2, count: 2 } })]);
  const chunks = [first, second];
  assert.deepEqual(chunkScope(first, { chunks }), { "NOTES.md": "any" });
  assert.deepEqual(chunkScope(second, { chunks }), {});
});

test("scopeYaml: quotes names YAML would read as null, a boolean or a number", () => {
  const names = ["null", "NULL", "Null", "~", "true", "False", "1.5", "0x1F", "1e3", "plain"];
  const scope: Record<string, ScopeRule> = { "null": "any", "true": { edit: names } };
  const text = scopeYaml(scope);
  assert.deepEqual(parse(text), scope);
  assert.match(text, /\bplain\b/);
  assert.doesNotMatch(text, /"plain"/);
});

test("renderChunk: an implement chunk tells the agent to change only its scope and that the rest is context", () => {
  const first = chunk(1, [unit({ file: "src/a.ts", entities: ["big"], part: { index: 1, count: 2 } })]);
  const second = chunk(2, [unit({ file: "src/a.ts", entities: ["big"], part: { index: 2, count: 2 } })]);
  const out = renderChunk(second, { result: resultOf([first, second], { mode: "implement" }) });
  assert.doesNotMatch(out, /own/);
  assert.match(out, /Change only what the scope below allows; the rest is context\./);
  assert.match(out, /```yaml\n\{\}\n```/);
});

test("scopeYaml: parses back to the same object and quotes <top-level>", () => {
  const scope: Record<string, ScopeRule> = {
    "src/a.ts": "any",
    "<top-level>": { edit: ["Foo::bar", "baz"], add: true as const },
    "src/b.ts": { edit: ["qux"] },
  };
  const text = scopeYaml(scope);
  assert.match(text, /"<top-level>"/);
  assert.deepEqual(parse(text), scope);
});

test("splitEntityWarnings: names an entity whose parts are in two chunks", () => {
  const first = chunk(1, [unit({ file: "src/a.ts", entities: ["big"], part: { index: 1, count: 2 } })]);
  const second = chunk(2, [unit({ file: "src/a.ts", entities: ["big"], part: { index: 2, count: 2 } })]);
  const warnings = splitEntityWarnings([first, second]);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /src\/a\.ts::big/);
  assert.match(warnings[0], /chunks 1, 2/);
});

test("renderText: ends with a result line", () => {
  const text = renderText(resultOf([chunk(1, [unit({ file: "src/a.ts" })])]));
  const lines = text.trimEnd().split("\n");
  assert.match(lines[lines.length - 1], /^result: 1 chunk, /);
});

test("renderText: says nothing to split for zero chunks", () => {
  const text = renderText(resultOf([]));
  const lines = text.trimEnd().split("\n");
  assert.match(lines[lines.length - 1], /^result: nothing to split/);
  assert.match(text, /nothing to split/);
});

interface EmptyCase {
  mode: SplitResult["mode"];
  pathMatchedNone?: true;
}

function emptyLine(options: EmptyCase): string | undefined {
  return renderText({ ...resultOf([]), ...options }).trimEnd().split("\n").at(-1);
}

test("renderText: an empty result names --path only when --path left out what the mode found", () => {
  assert.equal(emptyLine({ mode: "review" }), "result: nothing to split (no changes since the base)");
  assert.equal(emptyLine({ mode: "review", pathMatchedNone: true }), "result: nothing to split (--path matched none of the changes since the base)");
  assert.equal(emptyLine({ mode: "conflict" }), "result: nothing to split (no unmerged files)");
  assert.equal(emptyLine({ mode: "conflict", pathMatchedNone: true }), "result: nothing to split (--path matched none of the unmerged files)");
  assert.equal(emptyLine({ mode: "implement" }), "result: nothing to split (no files selected)");
  assert.equal(emptyLine({ mode: "implement", pathMatchedNone: true }), "result: nothing to split (--path matched no non-empty text file)");
});

test("renderChunk: uses a fence longer than any backtick run in the unit text", () => {
  const body = unit({ file: "src/a.ts", rows: [{ text: "+const s = ```x```;", line: 1 }] });
  const out = renderChunk(chunk(1, [body]), { result: resultOf([chunk(1, [body])]) });
  const fenceLines = out.split("\n").filter((line) => /^`{3,}/.test(line));
  assert.ok(fenceLines.length >= 2);
  const fence = fenceLines[0].match(/^`+/)![0];
  assert.ok(fence.length > 3, `fence ${fence} should be longer than 3`);
  assert.ok(out.includes("+const s = ```x```;"));
});

test("renderChunk: uses a diff fence for review mode", () => {
  const body = unit({ file: "src/a.ts" });
  const out = renderChunk(chunk(1, [body]), { result: resultOf([chunk(1, [body])]) });
  assert.ok(out.includes("```diff\n+const x = 1;\n```"));
});

test("renderChunk: includes the tier note", () => {
  const body = unit({ file: "src/a.ts", tier: "high", why: "exported" });
  const chunked = chunk(1, [body], { tier: "high" });
  const out = renderChunk(chunked, { result: resultOf([chunked], { notes: { high: "Read every line twice." } }) });
  assert.ok(out.includes("Read every line twice."));
  assert.match(out, /# Chunk 1 of 1 \(high\)/);
});

test("chunkFileName: pads to two digits", () => {
  assert.equal(chunkFileName(chunk(1, []), { count: 5 }), "chunk-01");
  assert.equal(chunkFileName(chunk(12, []), { count: 20 }), "chunk-12");
});

test("chunkFileName: widens past 99", () => {
  assert.equal(chunkFileName(chunk(7, []), { count: 150 }), "chunk-007");
  assert.equal(chunkFileName(chunk(100, []), { count: 150 }), "chunk-100");
});
