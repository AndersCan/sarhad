import assert from "node:assert/strict";
import { namesOtherSymbol } from "./resolve.ts";
import { pathToFileURL } from "node:url";
import type { NotifyOptions, RequestOptions, Session } from "./session.ts";
import { test } from "node:test";

interface RecordedCall {
  method: string;
  params: unknown;
}

interface FakeSessionOptions {
  /** One answer per textDocument/definition request, in order; undefined once exhausted. */
  answers: unknown[];
}

interface FakeSession {
  session: Session;
  calls: RecordedCall[];
}

function fakeSession(options: FakeSessionOptions): FakeSession {
  const calls: RecordedCall[] = [];
  const answers = [...options.answers];
  const session: Session = {
    request(method: string, call: RequestOptions): Promise<unknown> {
      calls.push({ method, params: call.params });
      return Promise.resolve(answers.shift());
    },
    notify(method: string, call: NotifyOptions): void {
      calls.push({ method, params: call.params });
    },
    close(): Promise<void> {
      return Promise.resolve();
    },
  };
  return { session, calls };
}

interface LocationOptions {
  line: number;
}

function location(file: string, options: LocationOptions): unknown {
  const line = options.line;
  return { uri: pathToFileURL(file).href, range: { start: { line, character: 0 }, end: { line, character: 5 } } };
}

interface LinkOptions {
  line: number;
}

function locationLink(file: string, options: LinkOptions): unknown {
  const line = options.line;
  return {
    originSelectionRange: { start: { line: 0, character: 0 }, end: { line: 0, character: 5 } },
    targetUri: pathToFileURL(file).href,
    targetRange: { start: { line, character: 0 }, end: { line, character: 10 } },
    targetSelectionRange: { start: { line, character: 0 }, end: { line, character: 5 } },
  };
}

const DECLARATION_FILE = "/repo/src/a.ts";
const OTHER_FILE = "/repo/src/c.ts";
const declaration = { file: DECLARATION_FILE, startLine: 1, endLine: 1 };

/** The real path of a file that has no symlinks: the path itself. */
function samePath(path: string): string {
  return path;
}

test("namesOtherSymbol: every mention resolving outside the declaration is true", async () => {
  const text = "function parse() {}\nparse();\n";
  const fake = fakeSession({ answers: [[location(OTHER_FILE, { line: 0 })], location(OTHER_FILE, { line: 0 })] });
  const result = await namesOtherSymbol({ session: fake.session, file: OTHER_FILE, text, name: "parse", declaration, realPath: samePath, opened: new Set<string>() });
  assert.equal(result, true);
});

test("namesOtherSymbol: a mention resolving into the declaration span is false", async () => {
  const text = "function parse() {}\nparse();\n";
  const fake = fakeSession({ answers: [location(OTHER_FILE, { line: 0 }), location(DECLARATION_FILE, { line: 0 })] });
  const result = await namesOtherSymbol({ session: fake.session, file: OTHER_FILE, text, name: "parse", declaration, realPath: samePath, opened: new Set<string>() });
  assert.equal(result, false);
});

test("namesOtherSymbol: a declaration hit outside the 1-based line span does not count", async () => {
  const text = "parse();\n";
  const fake = fakeSession({ answers: [location(DECLARATION_FILE, { line: 4 })] });
  const result = await namesOtherSymbol({ session: fake.session, file: OTHER_FILE, text, name: "parse", declaration, realPath: samePath, opened: new Set<string>() });
  assert.equal(result, true);
});

test("namesOtherSymbol: an empty, null or missing answer is false", async () => {
  const text = "parse();\n";
  const answers = [JSON.parse("null"), undefined, []];
  const results = await Promise.all(
    answers.map((answer) => {
      const fake = fakeSession({ answers: [answer] });
      return namesOtherSymbol({ session: fake.session, file: OTHER_FILE, text, name: "parse", declaration, realPath: samePath, opened: new Set<string>() });
    }),
  );
  assert.deepEqual(results, [false, false, false]);
});

test("namesOtherSymbol: LocationLink answers are read by targetUri and targetSelectionRange", async () => {
  const text = "parse();\n";
  const inside = fakeSession({ answers: [[locationLink(DECLARATION_FILE, { line: 0 })]] });
  const insideResult = await namesOtherSymbol({ session: inside.session, file: OTHER_FILE, text, name: "parse", declaration, realPath: samePath, opened: new Set<string>() });
  assert.equal(insideResult, false);
  const outside = fakeSession({ answers: [[locationLink(OTHER_FILE, { line: 3 })]] });
  const outsideResult = await namesOtherSymbol({ session: outside.session, file: OTHER_FILE, text, name: "parse", declaration, realPath: samePath, opened: new Set<string>() });
  assert.equal(outsideResult, true);
});

test("namesOtherSymbol: a definition target with no range is no usable target, so false", async () => {
  const text = "parse();\n";
  const fake = fakeSession({ answers: [[{ uri: pathToFileURL(OTHER_FILE).href }]] });
  const result = await namesOtherSymbol({ session: fake.session, file: OTHER_FILE, text, name: "parse", declaration, realPath: samePath, opened: new Set<string>() });
  assert.equal(result, false);
});

test("namesOtherSymbol: a definition target with no uri is no usable target, so false", async () => {
  const text = "parse();\n";
  const range = { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } };
  const fake = fakeSession({ answers: [[{ range }]] });
  const result = await namesOtherSymbol({ session: fake.session, file: OTHER_FILE, text, name: "parse", declaration, realPath: samePath, opened: new Set<string>() });
  assert.equal(result, false);
});

test("namesOtherSymbol: a bundled (non-file) target is outside the declaration, so true", async () => {
  const text = "parse();\n";
  const bundled = { uri: "bundled:///libs/lib.d.ts", range: { start: { line: 0, character: 0 }, end: { line: 0, character: 5 } } };
  const fake = fakeSession({ answers: [bundled] });
  const result = await namesOtherSymbol({ session: fake.session, file: OTHER_FILE, text, name: "parse", declaration, realPath: samePath, opened: new Set<string>() });
  assert.equal(result, true);
});

test("namesOtherSymbol: a file naming the entity only in a string key has no identifier leaf and is false without any request", async () => {
  const text = "import * as m from \"./a.ts\";\nexport const v = m[\"parse\"](\"x\");\n";
  const fake = fakeSession({ answers: [] });
  const result = await namesOtherSymbol({ session: fake.session, file: OTHER_FILE, text, name: "parse", declaration, realPath: samePath, opened: new Set<string>() });
  assert.equal(result, false);
  assert.deepEqual(fake.calls, []);
});

test("namesOtherSymbol: a file with no grammar (.txt) is false", async () => {
  const fake = fakeSession({ answers: [] });
  const result = await namesOtherSymbol({
    session: fake.session,
    file: "/repo/notes.txt",
    text: "parse\n",
    name: "parse",
    declaration,
    realPath: samePath,
    opened: new Set<string>(),
  });
  assert.equal(result, false);
  assert.deepEqual(fake.calls, []);
});

test("namesOtherSymbol: didOpen is sent before the first definition request, with the file text", async () => {
  const text = "parse();\n";
  const fake = fakeSession({ answers: [location(OTHER_FILE, { line: 0 })] });
  await namesOtherSymbol({ session: fake.session, file: OTHER_FILE, text, name: "parse", declaration, realPath: samePath, opened: new Set<string>() });
  const uri = pathToFileURL(OTHER_FILE).href;
  assert.deepEqual(fake.calls, [
    {
      method: "textDocument/didOpen",
      params: { textDocument: { uri, languageId: "typescript", version: 1, text } },
    },
    {
      method: "textDocument/definition",
      params: { textDocument: { uri }, position: { line: 0, character: 0 } },
    },
  ]);
});

test("namesOtherSymbol: positions are 0-based line and UTF-16 character of each mention", async () => {
  const text = 'const s = "é";\nconst t = parse(1);\n';
  const fake = fakeSession({ answers: [location(OTHER_FILE, { line: 0 })] });
  await namesOtherSymbol({ session: fake.session, file: OTHER_FILE, text, name: "parse", declaration, realPath: samePath, opened: new Set<string>() });
  assert.deepEqual(fake.calls[1]?.params, {
    textDocument: { uri: pathToFileURL(OTHER_FILE).href },
    position: { line: 1, character: 10 },
  });
});

test("namesOtherSymbol: a definition reached through a symlink is the declaration, so the file is false", async () => {
  const linked = "/linked/src/a.ts";
  const fake = fakeSession({ answers: [[location(linked, { line: 0 })]] });
  function throughLink(path: string): string {
    return path.replace("/linked/", "/repo/");
  }
  const text = "import { parse } from \"./a.ts\";\n";
  const result = await namesOtherSymbol({ session: fake.session, file: OTHER_FILE, text, name: "parse", declaration, realPath: throughLink, opened: new Set<string>() });
  assert.equal(result, false);
});

test("namesOtherSymbol: a file already opened on the session is not opened again", async () => {
  const elsewhere = [location(OTHER_FILE, { line: 0 })];
  const fake = fakeSession({ answers: [elsewhere, elsewhere] });
  const opened = new Set<string>();
  const text = "function parse(): void {}\n";
  await namesOtherSymbol({ session: fake.session, file: OTHER_FILE, text, name: "parse", declaration, realPath: samePath, opened });
  await namesOtherSymbol({ session: fake.session, file: OTHER_FILE, text, name: "parse", declaration, realPath: samePath, opened });
  const opens = fake.calls.filter((call) => call.method === "textDocument/didOpen");
  assert.equal(opens.length, 1);
});

test("namesOtherSymbol: a string-key use is kept when the same file's identifier resolves outside", async () => {
  const text = "import * as a from \"./a.ts\";\nimport { parse } from \"./other.ts\";\nexport const total = parse(\"y\") + a[\"parse\"](\"x\");\n";
  const outside = { uri: pathToFileURL("/repo/src/other.ts").href, range: { start: { line: 0, character: 0 }, end: { line: 0, character: 5 } } };
  const fake = fakeSession({ answers: [outside, outside] });
  const result = await namesOtherSymbol({ session: fake.session, file: OTHER_FILE, text, name: "parse", declaration, realPath: samePath, opened: new Set<string>() });
  assert.equal(result, false);
});
