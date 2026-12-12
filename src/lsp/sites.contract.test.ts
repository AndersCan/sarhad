import { test } from "node:test";
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { callerLines, declarationPosition } from "./sites.ts";
import type { CallerLines, CallerLinesOptions } from "./sites.ts";
import type { ServerSites, Site } from "./callers.ts";
import type { Span } from "../callers/symbol.ts";

const top = "/repo";
const USE = "src/use.ts";
const DECL = "src/decl.ts";

function identity(path: string): string {
  return path;
}

function linked(path: string): string {
  if (path === "/link") return "/repo";
  const rest = path.slice("/link".length);
  if (path.startsWith("/link/")) return `/repo${rest}`;
  return path;
}

interface SiteInOptions {
  line: number;
  character: number;
}

function siteIn(file: string, options: SiteInOptions): Site {
  return { uri: pathToFileURL(`${top}/${file}`).href, line: options.line, character: options.character };
}

interface RunOptions {
  texts: Map<string, string>;
  spans?: Span[];
  overrides?: Partial<CallerLinesOptions>;
  /** Leave out the references site that names the declaration, which every other test adds. */
  bare?: boolean;
}

/** The line, past every fixture, of the declaration a test does not care about. */
const FAR_SPAN: Span = { start: 1000, end: 1000 };

/** Runs callerLines; unless `bare`, its references also name the declaration at the start of the first span. */
function run(sites: ServerSites, options: RunOptions): Promise<CallerLines> {
  const { texts, spans = [FAR_SPAN], overrides = {} } = options;
  const declared = siteIn(DECL, { line: spans[0].start - 1, character: 0 });
  const references = options.bare === true ? sites.references : [...sites.references, declared];
  return callerLines({ references, calls: sites.calls }, { top, realPath: identity, texts, symbolFile: DECL, spans, positions: [], ...overrides });
}

test("a site's sarhad line is 1 plus the number of newlines before its offset, with \\r\\n, \\r and \\n breaks", async () => {
  const texts = new Map([[USE, "const f = 1;\r\nconst g = f;\rf();\nf();"]]);
  const sites = { references: [siteIn(USE, { line: 0, character: 6 }), siteIn(USE, { line: 1, character: 10 }), siteIn(USE, { line: 3, character: 0 })], calls: [] };
  assert.deepEqual(await run(sites, { texts }), { ok: true, files: [{ file: USE, lines: [1, 2, 3] }] });
});

test("a lone \\r starts a new LSP line but no new sarhad line, since sarhad lines count only \\n", async () => {
  const texts = new Map([[USE, "const f = 1;\rconst g = f;"]]);
  const sites = { references: [siteIn(USE, { line: 1, character: 10 })], calls: [] };
  assert.deepEqual(await run(sites, { texts }), { ok: true, files: [{ file: USE, lines: [1] }] });
});

test("a site whose line does not exist in the text is not kept", async () => {
  const texts = new Map([[USE, "const f = 1;\nf();"]]);
  const sites = { references: [siteIn(USE, { line: 5, character: 0 }), siteIn(USE, { line: 1, character: 0 })], calls: [] };
  assert.deepEqual(await run(sites, { texts }), { ok: true, files: [{ file: USE, lines: [2] }] });
});

test("a site whose character lies past the end of its line is not kept", async () => {
  const texts = new Map([[USE, "const f = 1;\nf();"]]);
  const sites = { references: [siteIn(USE, { line: 0, character: 40 }), siteIn(USE, { line: 1, character: 0 })], calls: [] };
  assert.deepEqual(await run(sites, { texts }), { ok: true, files: [{ file: USE, lines: [2] }] });
});

test("a site's character counts UTF-16 units, so a site after an emoji is inside the comment that follows it", async () => {
  const texts = new Map([[USE, 'const s = "\u{1F600}"; // f']]);
  const sites = { references: [], calls: [siteIn(USE, { line: 0, character: 19 })] };
  assert.deepEqual(await run(sites, { texts }), { ok: true, files: [] });
});

test("a site inside a comment is not kept", async () => {
  const texts = new Map([[USE, "// f is used below\nf();"]]);
  const sites = { references: [siteIn(USE, { line: 0, character: 3 }), siteIn(USE, { line: 1, character: 0 })], calls: [] };
  assert.deepEqual(await run(sites, { texts }), { ok: true, files: [{ file: USE, lines: [2] }] });
});

test("a site at the first character of a comment is not kept", async () => {
  const texts = new Map([[USE, "// f is used below\nf();"]]);
  const sites = { references: [siteIn(USE, { line: 0, character: 0 }), siteIn(USE, { line: 1, character: 0 })], calls: [] };
  assert.deepEqual(await run(sites, { texts }), { ok: true, files: [{ file: USE, lines: [2] }] });
});

test("a site inside an import_statement is not kept", async () => {
  const texts = new Map([[USE, 'import { f } from "./a";\nf();']]);
  const sites = { references: [siteIn(USE, { line: 0, character: 9 }), siteIn(USE, { line: 1, character: 0 })], calls: [] };
  assert.deepEqual(await run(sites, { texts }), { ok: true, files: [{ file: USE, lines: [2] }] });
});

test("a site at the offset where an import_statement ends is kept, since the node's end index is excluded", async () => {
  const texts = new Map([[USE, 'import { f } from "./a"; f();']]);
  const sites = { references: [siteIn(USE, { line: 0, character: 24 })], calls: [] };
  assert.deepEqual(await run(sites, { texts }), { ok: true, files: [{ file: USE, lines: [1] }] });
});

test("a site inside an import_alias is not kept", async () => {
  const texts = new Map([[USE, "import g = f;\nf();"]]);
  const sites = { references: [siteIn(USE, { line: 0, character: 11 }), siteIn(USE, { line: 1, character: 0 })], calls: [] };
  assert.deepEqual(await run(sites, { texts }), { ok: true, files: [{ file: USE, lines: [2] }] });
});

test("a site inside an export_statement with an export_clause is not kept", async () => {
  const texts = new Map([[USE, 'export { f } from "./a";\nf();']]);
  const sites = { references: [siteIn(USE, { line: 0, character: 9 }), siteIn(USE, { line: 1, character: 0 })], calls: [] };
  assert.deepEqual(await run(sites, { texts }), { ok: true, files: [{ file: USE, lines: [2] }] });
});

test("a site inside an export_statement with a * child is not kept", async () => {
  const texts = new Map([[USE, 'export * from "./a";\nf();']]);
  const sites = { references: [siteIn(USE, { line: 0, character: 9 }), siteIn(USE, { line: 1, character: 0 })], calls: [] };
  assert.deepEqual(await run(sites, { texts }), { ok: true, files: [{ file: USE, lines: [2] }] });
});

test("a site inside an export_statement with a namespace_export child is not kept", async () => {
  const texts = new Map([[USE, 'export * as n from "./a";\nf();']]);
  const sites = { references: [siteIn(USE, { line: 0, character: 12 }), siteIn(USE, { line: 1, character: 0 })], calls: [] };
  assert.deepEqual(await run(sites, { texts }), { ok: true, files: [{ file: USE, lines: [2] }] });
});

test("a site inside an export_statement whose only named child is an identifier (export default f;) is not kept", async () => {
  const texts = new Map([[USE, "export default f;\nf();"]]);
  const sites = { references: [siteIn(USE, { line: 0, character: 15 }), siteIn(USE, { line: 1, character: 0 })], calls: [] };
  assert.deepEqual(await run(sites, { texts }), { ok: true, files: [{ file: USE, lines: [2] }] });
});

test("a site inside an export_statement whose only named child is an identifier (export = f;) is not kept", async () => {
  const texts = new Map([[USE, "export = f;\nf();"]]);
  const sites = { references: [siteIn(USE, { line: 0, character: 9 }), siteIn(USE, { line: 1, character: 0 })], calls: [] };
  assert.deepEqual(await run(sites, { texts }), { ok: true, files: [{ file: USE, lines: [2] }] });
});

test("a site in export const g = f; is kept, since it is not a re-export", async () => {
  const texts = new Map([[USE, "export const g = f;"]]);
  const sites = { references: [siteIn(USE, { line: 0, character: 17 })], calls: [] };
  assert.deepEqual(await run(sites, { texts }), { ok: true, files: [{ file: USE, lines: [1] }] });
});

test("a site in export default f(1); is kept, since its named child is not an identifier", async () => {
  const texts = new Map([[USE, "export default f(1);"]]);
  const sites = { references: [siteIn(USE, { line: 0, character: 15 })], calls: [] };
  assert.deepEqual(await run(sites, { texts }), { ok: true, files: [{ file: USE, lines: [1] }] });
});

test("a site in a file no grammar covers keeps every site that passes the other checks", async () => {
  const texts = new Map([["notes.txt", "// f\nimport f from x"]]);
  const sites = { references: [siteIn("notes.txt", { line: 0, character: 3 })], calls: [siteIn("notes.txt", { line: 1, character: 7 })] };
  assert.deepEqual(await run(sites, { texts }), { ok: true, files: [{ file: "notes.txt", lines: [1, 2] }] });
});

test("a site whose uri does not start with file: names no file", async () => {
  const texts = new Map([[USE, "const f = 1;\nf();"]]);
  const sites = { references: [{ uri: "https://example.com/repo/src/use.ts", line: 1, character: 0 }], calls: [] };
  assert.deepEqual(await run(sites, { texts }), { ok: true, files: [] });
});

test("a site whose uri fileURLToPath throws on names no file", async () => {
  const texts = new Map([[USE, "const f = 1;\nf();"]]);
  const sites = { references: [{ uri: "file:///repo/src%2Fuse.ts", line: 1, character: 0 }], calls: [] };
  assert.deepEqual(await run(sites, { texts }), { ok: true, files: [] });
});

test("a path outside the top names no file", async () => {
  const texts = new Map([["../repo-other/src/use.ts", "const f = 1;\nf();"]]);
  const sites = { references: [siteIn("../repo-other/src/use.ts", { line: 1, character: 0 })], calls: [] };
  assert.deepEqual(await run(sites, { texts }), { ok: true, files: [] });
});

test("an empty relative path names no file", async () => {
  const texts = new Map([["", "const f = 1;\nf();"]]);
  const sites = { references: [{ uri: pathToFileURL(top).href, line: 1, character: 0 }], calls: [] };
  assert.deepEqual(await run(sites, { texts }), { ok: true, files: [] });
});

test("a backslash in the relative path becomes /", async () => {
  const texts = new Map([["src/b.ts", "const f = 1;\nf();"]]);
  const sites = { references: [{ uri: pathToFileURL(`${top}/src\\b.ts`).href, line: 1, character: 0 }], calls: [] };
  assert.deepEqual(await run(sites, { texts }), { ok: true, files: [{ file: "src/b.ts", lines: [2] }] });
});

test("realPath is applied to the top, so a linked top and a site in the target tree compare as one tree", async () => {
  const texts = new Map([[USE, "const f = 1;\nf();"]]);
  const sites = { references: [siteIn(USE, { line: 0, character: 0 })], calls: [] };
  assert.deepEqual(await run(sites, { texts, overrides: { top: "/link", realPath: linked } }), {
    ok: true,
    files: [{ file: USE, lines: [1] }],
  });
});

test("realPath is applied to the site's path, so a site reached through a link is named by its target", async () => {
  const texts = new Map([[USE, "const f = 1;\nf();"]]);
  const sites = { references: [{ uri: pathToFileURL("/link/src/use.ts").href, line: 0, character: 0 }], calls: [] };
  assert.deepEqual(await run(sites, { texts, overrides: { realPath: linked } }), {
    ok: true,
    files: [{ file: USE, lines: [1] }],
  });
});

test("a path outside the top names no file even when texts has its relative key", async () => {
  const texts = new Map([["../elsewhere/src/use.ts", "const f = 1;\nf();"]]);
  const sites = { references: [{ uri: pathToFileURL("/elsewhere/src/use.ts").href, line: 1, character: 0 }], calls: [] };
  assert.deepEqual(await run(sites, { texts }), { ok: true, files: [] });
});

test("files are listed in JavaScript's default string order", async () => {
  const texts = new Map([
    ["src/a.ts", "const f = 1;"],
    ["src/B.ts", "const f = 1;"],
  ]);
  const sites = { references: [], calls: [siteIn("src/a.ts", { line: 0, character: 0 }), siteIn("src/B.ts", { line: 0, character: 0 })] };
  assert.deepEqual(await run(sites, { texts }), {
    ok: true,
    files: [
      { file: "src/B.ts", lines: [1] },
      { file: "src/a.ts", lines: [1] },
    ],
  });
});

test("lines hold each kept site's sarhad line once, ascending, across references and calls", async () => {
  const texts = new Map([[USE, "const f = 1;\nf();\nf();"]]);
  const sites = { references: [siteIn(USE, { line: 2, character: 0 })], calls: [siteIn(USE, { line: 0, character: 0 }), siteIn(USE, { line: 0, character: 3 })] };
  assert.deepEqual(await run(sites, { texts }), { ok: true, files: [{ file: USE, lines: [1, 3] }] });
});

test("no kept site gives { ok: true, files: [] }", async () => {
  const texts = new Map([[USE, "// f"]]);
  const sites = { references: [], calls: [siteIn(USE, { line: 0, character: 3 })] };
  assert.deepEqual(await run(sites, { texts }), { ok: true, files: [] });
});

const DECL_TEXT = "const a = 1;\nconst f = 2;\nf();\nf();\nf();";

test("a site in symbolFile inside the top-level statement that holds a position is not kept", async () => {
  const texts = new Map([[DECL, DECL_TEXT]]);
  const sites = {
    references: [],
    calls: [siteIn(DECL, { line: 0, character: 0 }), siteIn(DECL, { line: 1, character: 0 }), siteIn(DECL, { line: 2, character: 0 }), siteIn(DECL, { line: 3, character: 0 })],
  };
  assert.deepEqual(await run(sites, { texts, spans: [{ start: 2, end: 3 }], overrides: { positions: [{ line: 1, character: 6 }] } }), {
    ok: true,
    files: [{ file: DECL, lines: [1, 3, 4] }],
  });
});

test("a site in symbolFile outside the statement that holds a position is kept", async () => {
  const texts = new Map([[DECL, DECL_TEXT]]);
  const sites = { references: [], calls: [siteIn(DECL, { line: 0, character: 0 }), siteIn(DECL, { line: 4, character: 0 })] };
  assert.deepEqual(await run(sites, { texts, spans: [{ start: 2, end: 3 }], overrides: { positions: [{ line: 1, character: 6 }] } }), {
    ok: true,
    files: [{ file: DECL, lines: [1, 5] }],
  });
});

test("a references site in symbolFile on a span's first line names the declaration", async () => {
  const texts = new Map([[DECL, DECL_TEXT]]);
  const sites = { references: [siteIn(DECL, { line: 1, character: 0 })], calls: [] };
  assert.deepEqual(await run(sites, { texts, spans: [{ start: 2, end: 4 }], bare: true, overrides: { positions: [{ line: 1, character: 6 }] } }), { ok: true, files: [] });
});

test("a references site in symbolFile on a span's last line names the declaration", async () => {
  const texts = new Map([[DECL, DECL_TEXT]]);
  const sites = { references: [siteIn(DECL, { line: 3, character: 0 })], calls: [] };
  assert.deepEqual(await run(sites, { texts, spans: [{ start: 2, end: 4 }], bare: true, overrides: { positions: [{ line: 1, character: 6 }] } }), { ok: true, files: [{ file: DECL, lines: [4] }] });
});

test("a references site in symbolFile on the line after a span does not name the declaration, so the result is { ok: false }", async () => {
  const texts = new Map([[DECL, DECL_TEXT]]);
  const sites = { references: [siteIn(DECL, { line: 4, character: 0 })], calls: [] };
  assert.deepEqual(await run(sites, { texts, spans: [{ start: 2, end: 4 }], bare: true }), { ok: false });
});

test("no references site naming the declaration gives { ok: false }, whatever other sites would be kept", async () => {
  const texts = new Map([
    [DECL, DECL_TEXT],
    [USE, "const f = 1;"],
  ]);
  const sites = { references: [siteIn(DECL, { line: 1, character: 0 })], calls: [siteIn(USE, { line: 0, character: 0 })] };
  assert.deepEqual(await run(sites, { texts, spans: [{ start: 3, end: 3 }], bare: true }), { ok: false });
});

test("texts lacking symbolFile: a references site names the declaration on its LSP line + 1", async () => {
  const texts = new Map([[USE, "const f = 1;"]]);
  const sites = { references: [siteIn(DECL, { line: 2, character: 0 })], calls: [] };
  assert.deepEqual(await run(sites, { texts, spans: [{ start: 3, end: 3 }], bare: true }), { ok: true, files: [] });
});

test("texts lacking symbolFile: the references site's line is LSP line + 1, not LSP line", async () => {
  const texts = new Map([[USE, "const f = 1;"]]);
  const sites = { references: [siteIn(DECL, { line: 2, character: 0 })], calls: [siteIn(USE, { line: 0, character: 0 })] };
  assert.deepEqual(await run(sites, { texts, spans: [{ start: 2, end: 2 }], bare: true }), { ok: false });
});

test("only references name the declaration: a calls site in symbolFile on a span line leaves the result { ok: false }", async () => {
  const texts = new Map([
    [DECL, DECL_TEXT],
    [USE, "const f = 1;"],
  ]);
  const sites = { references: [], calls: [siteIn(DECL, { line: 1, character: 0 }), siteIn(USE, { line: 0, character: 0 })] };
  assert.deepEqual(await run(sites, { texts, spans: [{ start: 2, end: 2 }], bare: true }), { ok: false });
});

// declarationPosition

test("the first identifier leaf in text order whose text is the name, inside the span, gives its position", async () => {
  const text = "const a = 1;\nconst f = 2;\nf();";
  assert.deepEqual(await declarationPosition(USE, { text, name: "f", span: { start: 1, end: 3 } }), {
    line: 1,
    character: 6,
  });
});

test("a leaf whose type does not end in identifier is skipped, even when its text is the name", async () => {
  const text = "const x: number = 1;\nconst number = 2;";
  assert.deepEqual(await declarationPosition(USE, { text, name: "number", span: { start: 1, end: 2 } }), {
    line: 1,
    character: 6,
  });
});

test("a property_identifier leaf counts as an identifier leaf", async () => {
  const text = "class C {\n  f() {}\n}";
  assert.deepEqual(await declarationPosition(USE, { text, name: "f", span: { start: 2, end: 2 } }), {
    line: 1,
    character: 2,
  });
});

test("span lines count only \\n, while the position's line counts each \\r", async () => {
  const text = "const a = 1;\rconst f = 2;";
  assert.deepEqual(await declarationPosition(USE, { text, name: "f", span: { start: 1, end: 1 } }), {
    line: 1,
    character: 6,
  });
});

test("a \\r\\n break counts once in the position's line", async () => {
  const text = "const a = 1;\r\nconst f = 2;";
  assert.deepEqual(await declarationPosition(USE, { text, name: "f", span: { start: 2, end: 2 } }), {
    line: 1,
    character: 6,
  });
});

test("the position's character counts UTF-16 units from the last break", async () => {
  const text = 'const s = "\u{1F600}"; const f = 1;';
  assert.deepEqual(await declarationPosition(USE, { text, name: "f", span: { start: 1, end: 1 } }), {
    line: 0,
    character: 22,
  });
});

test("a leaf on a span's first and last line is found", async () => {
  const text = "const a = 1;\nconst b = 2;\nf();";
  assert.deepEqual(await declarationPosition(USE, { text, name: "f", span: { start: 3, end: 3 } }), {
    line: 2,
    character: 0,
  });
});

test("undefined when no grammar covers the file", async () => {
  const position = await declarationPosition("notes.txt", {
    text: "const f = 1;",
    name: "f",
    span: { start: 1, end: 1 },
  });
  assert.equal(position, undefined);
});

test("undefined when no identifier leaf has the name", async () => {
  const position = await declarationPosition(USE, { text: "const g = 1;", name: "f", span: { start: 1, end: 1 } });
  assert.equal(position, undefined);
});

test("undefined when the name's identifier leaves all lie outside the span", async () => {
  const position = await declarationPosition(USE, {
    text: "const f = 1;\nconst g = 2;",
    name: "f",
    span: { start: 2, end: 2 },
  });
  assert.equal(position, undefined);
});

test("a site whose character equals its line's length without the break is kept", async () => {
  const texts = new Map([[USE, "f();\r\nconst g = 1;"]]);
  const sites = { references: [siteIn(USE, { line: 0, character: 4 })], calls: [] };
  assert.deepEqual(await run(sites, { texts }), { ok: true, files: [{ file: USE, lines: [1] }] });
});

test("a final break is followed by an empty line that exists", async () => {
  const texts = new Map([[USE, "f();\n"]]);
  const sites = { references: [siteIn(USE, { line: 1, character: 0 }), siteIn(USE, { line: 2, character: 0 })], calls: [] };
  assert.deepEqual(await run(sites, { texts }), { ok: true, files: [{ file: USE, lines: [2] }] });
});

test("a file at the top whose name starts with .. is named", async () => {
  const texts = new Map([["..config.ts", "f();\n"]]);
  const sites = { references: [siteIn("..config.ts", { line: 0, character: 0 })], calls: [] };
  assert.deepEqual(await run(sites, { texts }), { ok: true, files: [{ file: "..config.ts", lines: [1] }] });
});
