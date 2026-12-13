import { callerLines, declarationPosition } from "./sites.ts";
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { test } from "node:test";

const TOP = "/repo";

function uriOf(file: string): string {
  return pathToFileURL(`${TOP}/${file}`).href;
}

function identity(path: string): string {
  return path;
}

test("callerLines: a reference in another file on a span's line does not name the declaration", async () => {
  const texts = new Map([["src/use.ts", "f();\n"]]);
  const sites = { references: [{ uri: uriOf("src/use.ts"), line: 0, character: 0 }], calls: [] };
  const options = { top: TOP, realPath: identity, texts, symbolFile: "src/decl.ts", spans: [{ start: 1, end: 1 }], positions: [] };
  assert.deepEqual(await callerLines(sites, options), { ok: false });
});

test("callerLines: a \\r\\n break is one LSP line break, and two \\n in a row are two", async () => {
  const texts = new Map([["src/use.ts", "a;\r\nf();\n\nf();\n"]]);
  const declared = { uri: uriOf("src/decl.ts"), line: 0, character: 0 };
  const sites = { references: [declared, { uri: uriOf("src/use.ts"), line: 1, character: 0 }, { uri: uriOf("src/use.ts"), line: 3, character: 0 }], calls: [] };
  const options = { top: TOP, realPath: identity, texts, symbolFile: "src/decl.ts", spans: [{ start: 1, end: 1 }], positions: [] };
  assert.deepEqual(await callerLines(sites, options), { ok: true, files: [{ file: "src/use.ts", lines: [2, 4] }] });
});

test("callerLines: a site inside a template string's import-like text is kept, since it is no import statement", async () => {
  const texts = new Map([["src/use.ts", "const s = `import ${f}`;\n"]]);
  const declared = { uri: uriOf("src/decl.ts"), line: 0, character: 0 };
  const sites = { references: [declared], calls: [{ uri: uriOf("src/use.ts"), line: 0, character: 20 }] };
  const options = { top: TOP, realPath: identity, texts, symbolFile: "src/decl.ts", spans: [{ start: 1, end: 1 }], positions: [] };
  assert.deepEqual(await callerLines(sites, options), { ok: true, files: [{ file: "src/use.ts", lines: [1] }] });
});

test("declarationPosition: a name after a \\r\\n is on the next LSP line, from its start", async () => {
  const text = "// x\r\nexport function f() {}\n";
  assert.deepEqual(await declarationPosition("src/a.ts", { text, name: "f", span: { start: 2, end: 2 } }), { line: 1, character: 16 });
});

test("callerLines: a site after the definition on its own line is kept; one inside it is not", async () => {
  const text = "export const foo = 1; export const bar = foo * 2;\n";
  const texts = new Map([["src/decl.ts", text]]);
  const declared = { uri: uriOf("src/decl.ts"), line: 0, character: 13 };
  const sites = { references: [declared, { uri: uriOf("src/decl.ts"), line: 0, character: 41 }], calls: [] };
  const options = { top: TOP, realPath: identity, texts, symbolFile: "src/decl.ts", spans: [{ start: 1, end: 1 }], positions: [{ line: 0, character: 13 }] };
  assert.deepEqual(await callerLines(sites, options), { ok: true, files: [{ file: "src/decl.ts", lines: [1] }] });
});

test("callerLines: a recursive call inside the definition is not kept, a call after it is", async () => {
  const text = "function f(): void {\n  f();\n}\nf();\n";
  const texts = new Map([["src/decl.ts", text]]);
  const uri = uriOf("src/decl.ts");
  const sites = { references: [{ uri, line: 0, character: 9 }, { uri, line: 1, character: 2 }, { uri, line: 3, character: 0 }], calls: [] };
  const options = { top: TOP, realPath: identity, texts, symbolFile: "src/decl.ts", spans: [{ start: 1, end: 3 }], positions: [{ line: 0, character: 9 }] };
  assert.deepEqual(await callerLines(sites, options), { ok: true, files: [{ file: "src/decl.ts", lines: [4] }] });
});

interface DeclFileOptions {
  text: string;
  /** The characters on line 0 of each site in src/decl.ts. */
  characters: number[];
  position: { line: number; character: number };
}

/** callerLines over one src/decl.ts whose definition's name starts at `position`, with sites on its line 0. */
function inDeclFile(options: DeclFileOptions) {
  const uri = uriOf("src/decl.ts");
  const references = [{ uri, line: options.position.line, character: options.position.character }];
  for (const character of options.characters) references.push({ uri, line: 0, character });
  const texts = new Map([["src/decl.ts", options.text]]);
  return callerLines({ references, calls: [] }, { top: TOP, realPath: identity, texts, symbolFile: "src/decl.ts", spans: [{ start: 1, end: 1 }], positions: [options.position] });
}

test("callerLines: a call in a sibling declarator of the definition's statement is kept", async () => {
  const text = "export const f = (n: number): number => n,\n  g = (): number => f(2);\n";
  const texts = new Map([["src/decl.ts", text]]);
  const uri = uriOf("src/decl.ts");
  const declared = { uri, line: 0, character: text.indexOf("f =") };
  const call = { uri, line: 1, character: "  g = (): number => ".length };
  const sites = { references: [declared, call], calls: [] };
  const options = { top: TOP, realPath: identity, texts, symbolFile: "src/decl.ts", spans: [{ start: 1, end: 1 }], positions: [{ line: 0, character: declared.character }] };
  assert.deepEqual(await callerLines(sites, options), { ok: true, files: [{ file: "src/decl.ts", lines: [2] }] });
});

test("callerLines: a site right at the end of the definition's statement is kept", async () => {
  assert.deepEqual(await inDeclFile({ text: "function f() {}f();\n", characters: [15], position: { line: 0, character: 9 } }), {
    ok: true,
    files: [{ file: "src/decl.ts", lines: [1] }],
  });
});

test("callerLines: a position at the very start of a statement puts that statement in the definition", async () => {
  assert.deepEqual(await inDeclFile({ text: "f = 1; g(f);\n", characters: [0], position: { line: 0, character: 0 } }), { ok: true, files: [] });
});

test("callerLines: a position at a statement's end belongs to the next statement only", async () => {
  assert.deepEqual(await inDeclFile({ text: "const a = f;const f = 2;\n", characters: [10], position: { line: 0, character: 12 } }), {
    ok: true,
    files: [{ file: "src/decl.ts", lines: [1] }],
  });
});

test("callerLines: positions mark the definition in the symbol's file only, not in another file", async () => {
  const declared = { uri: uriOf("src/decl.ts"), line: 0, character: 9 };
  const texts = new Map([["src/use.ts", "f();\n"]]);
  const sites = { references: [declared, { uri: uriOf("src/use.ts"), line: 0, character: 0 }], calls: [] };
  const options = { top: TOP, realPath: identity, texts, symbolFile: "src/decl.ts", spans: [{ start: 1, end: 1 }], positions: [{ line: 0, character: 0 }] };
  assert.deepEqual(await callerLines(sites, options), { ok: true, files: [{ file: "src/use.ts", lines: [1] }] });
});
