import { test } from "node:test";
import assert from "node:assert/strict";
import { parse } from "yaml";
import { type Chunk, type Unit, unitOf } from "./pack.ts";
import {
  chunkFileName, INTRO, renderChunk, renderJson, renderText, scopeYaml, splitEntityWarnings, type SplitResult,
} from "./render.ts";
import { chunkScope, type ScopeRule } from "../implement/scope.ts";
import { estimateTokens } from "./tokens.ts";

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

test("chunkScope: a file spread over two chunks gives the first add and edit, the second edit and its entities' add patterns", () => {
  const first = chunk(1, [unit({ file: "src/a.ts", entities: ["one"] })]);
  const second = chunk(2, [unit({ file: "src/a.ts", entities: ["two"] })]);
  const chunks = [first, second];
  assert.deepEqual(chunkScope(first, { chunks }), { "src/a.ts": { edit: ["one"], add: true } });
  assert.deepEqual(chunkScope(second, { chunks }), { "src/a.ts": { edit: ["two"], add: ["two*"] } });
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
  assert.deepEqual(chunkScope(body, { chunks }), { "src/a.ts": { edit: ["calc"], add: ["calc*"] } });
});

test("chunkScope: add goes to the chunk with the file's first lines when a later run sits in an earlier chunk", () => {
  const late = chunk(1, [unit({ file: "src/a.ts", entities: ["two"], rows: [{ text: "two", line: 9 }] })]);
  const early = chunk(2, [unit({ file: "src/a.ts", entities: ["one"], rows: [{ text: "one", line: 1 }] })]);
  const chunks = [late, early];
  assert.deepEqual(chunkScope(early, { chunks }), { "src/a.ts": { edit: ["one"], add: true } });
  assert.deepEqual(chunkScope(late, { chunks }), { "src/a.ts": { edit: ["two"], add: ["two*"] } });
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

test("chunkScope: an entity whose rows sit only in a later part is edited by the chunk holding that part", () => {
  const first = chunk(1, [unit({ file: "src/a.ts", entities: ["a"], part: { index: 1, count: 2 } })]);
  const second = chunk(2, [unit({ file: "src/a.ts", entities: ["b"], part: { index: 2, count: 2 } })]);
  const chunks = [first, second];
  assert.deepEqual(chunkScope(first, { chunks }), { "src/a.ts": { edit: ["a"], add: true } });
  assert.deepEqual(chunkScope(second, { chunks }), { "src/a.ts": { edit: ["b"], add: ["b*"] } });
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
  const whole = unit({ file: "src/a.ts", entities: ["big"] });
  const first = chunk(1, [unit({ file: "src/a.ts", entities: ["big"], part: { index: 1, count: 2 }, whole })]);
  const second = chunk(2, [unit({ file: "src/a.ts", entities: ["big"], part: { index: 2, count: 2 }, whole })]);
  assert.deepEqual(splitEntityWarnings([first, second]), ["big in src/a.ts is spread over chunks 1, 2"]);
});

test("splitEntityWarnings: warns per entity of the unit cut, though its parts name different entities", () => {
  const whole = unit({ file: "a.ts", entities: ["a", "b", "c"] });
  const first = chunk(1, [unit({ file: "a.ts", entities: ["a", "b"], part: { index: 1, count: 3 }, whole })]);
  const second = chunk(2, [unit({ file: "a.ts", entities: ["b"], part: { index: 2, count: 3 }, whole })]);
  const third = chunk(3, [unit({ file: "a.ts", entities: ["b", "c"], part: { index: 3, count: 3 }, whole })]);
  assert.deepEqual(splitEntityWarnings([first, second, third]), ["b in a.ts is spread over chunks 1, 2, 3"]);
});

test("splitEntityWarnings: two units with no entity in one file are not one", () => {
  const top = unit({ file: "a.md", entities: [], rows: [{ text: "+x", line: 1 }, { text: "+y", line: 2 }] });
  const bottom = unit({ file: "a.md", entities: [], rows: [{ text: "+x", line: 50 }, { text: "+y", line: 51 }] });
  function part(whole: Unit, options: { index: number }): Unit {
    const { index } = options;
    return unit({ file: "a.md", entities: [], rows: whole.rows.slice(index - 1, index), part: { index, count: 2 }, whole });
  }
  const first = chunk(1, [part(top, { index: 1 }), part(top, { index: 2 })]);
  const second = chunk(2, [part(bottom, { index: 1 }), part(bottom, { index: 2 })]);
  assert.deepEqual(splitEntityWarnings([first, second]), []);
  const spread = chunk(3, [part(bottom, { index: 2 })]);
  assert.deepEqual(splitEntityWarnings([first, chunk(2, [part(bottom, { index: 1 })]), spread]),
    ["a.md:50-51 is larger than the budget and spread over chunks 2, 3"]);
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

test("renderChunk: a unit's cost covers the wider fence its backticks need", () => {
  const backticks = "`".repeat(60);
  const body = unitOf({ file: "src/a.ts", rows: [{ text: `const fence = '${backticks}';`, line: 1 }], entities: [] });
  const result = resultOf([chunk(1, [body])], { mode: "implement" });
  const written = estimateTokens(renderChunk(chunk(1, [body]), { result })) - estimateTokens(renderChunk(chunk(1, []), { result }));
  assert.ok(written <= body.tokens, `written ${written}, costed ${body.tokens}`);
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
  assert.equal(chunkFileName(chunk(1, []), { count: 5, prefix: "chunk" }), "chunk-01");
  assert.equal(chunkFileName(chunk(12, []), { count: 20, prefix: "chunk" }), "chunk-12");
});

test("chunkFileName: widens past 99", () => {
  assert.equal(chunkFileName(chunk(7, []), { count: 150, prefix: "chunk" }), "chunk-007");
  assert.equal(chunkFileName(chunk(100, []), { count: 150, prefix: "chunk" }), "chunk-100");
});

test("chunkFileName: uses the given prefix", () => {
  assert.equal(chunkFileName(chunk(3, []), { count: 5, prefix: "impl" }), "impl-03");
  assert.equal(chunkFileName(chunk(7, []), { count: 150, prefix: "impl.callers" }), "impl.callers-007");
});

function callersChunk(): Chunk {
  const rows = [{ text: "  export function status(): string {", line: 5 }, { text: '>   return git(["status"]);', line: 6 }, { text: "  }", line: 7 }];
  return chunk(1, [{ file: "src/app.ts", rows, tokens: 40, entities: ["status"] }, { file: "src/app.ts", rows: [{ text: '> import { git } from "./git.ts";', line: 1 }], tokens: 20, entities: ["<top-level>"] }]);
}

test("renderChunk callers: the symbol line and a scope of exactly the chunk's entities follow the intro", () => {
  const callers = callersChunk();
  const text = renderChunk(callers, { result: resultOf([callers], { mode: "callers", symbol: "src/git.ts::git" }) });
  assert.equal(text, [
    "# Chunk 1 of 1, ~60 tokens", "", INTRO.callers, "", "Symbol: src/git.ts::git", "", "Scope:", "", "```yaml", 'src/app.ts: { edit: [status, "<top-level>"] }', "```",
    "", "## src/app.ts:5-7: status", "", "```", "  export function status(): string {", '>   return git(["status"]);', "  }", "```",
    "", "## src/app.ts:1: <top-level>", "", "```", '> import { git } from "./git.ts";', "```", "",
  ].join("\n"));
});

test("renderJson callers: the report names the symbol, and each chunk carries its scope", () => {
  const callers = callersChunk();
  const report = JSON.parse(renderJson(resultOf([callers], { mode: "callers", symbol: "src/git.ts::git" }), {}));
  assert.deepEqual(report, {
    mode: "callers", maxTokens: 1000, symbol: "src/git.ts::git", totalTokens: 60, warnings: [],
    chunks: [{
      id: 1, tokens: 60, scope: { "src/app.ts": { edit: ["status", "<top-level>"] } },
      units: [
        { file: "src/app.ts", lines: [5, 7], entities: ["status"], tokens: 40 },
        { file: "src/app.ts", lines: [1, 1], entities: ["<top-level>"], tokens: 20 },
      ],
    }],
  });
});

test("renderText callers: an empty result says why, --path or no caller", () => {
  const texts = [renderText(resultOf([], { mode: "callers" })), renderText(resultOf([], { mode: "callers", pathMatchedNone: true }))];
  assert.deepEqual(texts, [
    "result: nothing to split (nothing names the symbol outside its definition)\n",
    "result: nothing to split (--path matched none of the files that name the symbol)\n",
  ]);
});
