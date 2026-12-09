import { definitionsOf, parseSymbol } from "./symbol.ts";
import assert from "node:assert/strict";
import { test } from "node:test";

const FILE = "src/callers/symbol.ts";

const MODULE_TEXT = `import { join } from "node:path";

export function parseSymbol(raw: string): string {
  return raw.trim();
}

export function other(): void {}
`;

test("parseSymbol accepts a file and a name split at ::", function () {
  assert.deepEqual(parseSymbol("src/callers/symbol.ts::parseSymbol"), {
    ok: true,
    symbol: { file: "src/callers/symbol.ts", name: "parseSymbol" },
  });
});

test("parseSymbol keeps the file as written, with no path normalising", function () {
  assert.deepEqual(parseSymbol("./src//callers/symbol.ts::parseSymbol"), {
    ok: true,
    symbol: { file: "./src//callers/symbol.ts", name: "parseSymbol" },
  });
});

test("parseSymbol keeps the file as written, with no trimming", function () {
  assert.deepEqual(parseSymbol(" src/callers/symbol.ts::parseSymbol"), {
    ok: true,
    symbol: { file: " src/callers/symbol.ts", name: "parseSymbol" },
  });
});

test("parseSymbol accepts $, _ and digits after the first character of a name", function () {
  assert.deepEqual(parseSymbol("src/callers/symbol.ts::$cache_2"), {
    ok: true,
    symbol: { file: "src/callers/symbol.ts", name: "$cache_2" },
  });
});

test("parseSymbol accepts Unicode letters in a name", function () {
  assert.deepEqual(parseSymbol("src/i18n.ts::größe"), {
    ok: true,
    symbol: { file: "src/i18n.ts", name: "größe" },
  });
});

test("parseSymbol refuses a value with no ::", function () {
  assert.deepEqual(parseSymbol("src/callers/symbol.ts"), {
    ok: false,
    message: `--symbol must be <file>::<name>, not "src/callers/symbol.ts"`,
  });
});

test("parseSymbol refuses an empty file", function () {
  assert.deepEqual(parseSymbol("::parseSymbol"), {
    ok: false,
    message: `--symbol must be <file>::<name>, not "::parseSymbol"`,
  });
});

test("parseSymbol refuses an empty name", function () {
  assert.deepEqual(parseSymbol("src/callers/symbol.ts::"), {
    ok: false,
    message: `--symbol must be <file>::<name>, not "src/callers/symbol.ts::"`,
  });
});

test("parseSymbol splits at the first ::, so a member A::b is refused as a name", function () {
  assert.deepEqual(parseSymbol("src/callers/symbol.ts::A::b"), {
    ok: false,
    message: `--symbol must be <file>::<name>, not "src/callers/symbol.ts::A::b"`,
  });
});

test("parseSymbol refuses <top-level> as a name", function () {
  assert.deepEqual(parseSymbol("src/callers/symbol.ts::<top-level>"), {
    ok: false,
    message: `--symbol must be <file>::<name>, not "src/callers/symbol.ts::<top-level>"`,
  });
});

test("parseSymbol refuses a name with a space, such as test x", function () {
  assert.deepEqual(parseSymbol("src/callers/symbol.ts::test x"), {
    ok: false,
    message: `--symbol must be <file>::<name>, not "src/callers/symbol.ts::test x"`,
  });
});

test("parseSymbol refuses a name with #, such as a#2", function () {
  assert.deepEqual(parseSymbol("src/callers/symbol.ts::a#2"), {
    ok: false,
    message: `--symbol must be <file>::<name>, not "src/callers/symbol.ts::a#2"`,
  });
});

test("parseSymbol refuses a name that starts with a digit", function () {
  assert.deepEqual(parseSymbol("src/callers/symbol.ts::2fast"), {
    ok: false,
    message: `--symbol must be <file>::<name>, not "src/callers/symbol.ts::2fast"`,
  });
});

test("definitionsOf gives the 1-based inclusive lines of one top-level function", async function () {
  assert.deepEqual(await definitionsOf({ file: FILE, name: "parseSymbol" }, { text: MODULE_TEXT }), {
    ok: true,
    spans: [{ start: 3, end: 5 }],
  });
});

test("definitionsOf gives a one-line definition a span whose start equals its end", async function () {
  assert.deepEqual(await definitionsOf({ file: FILE, name: "other" }, { text: MODULE_TEXT }), {
    ok: true,
    spans: [{ start: 7, end: 7 }],
  });
});

test("definitionsOf span of a top-level const includes its export keyword and whole declaration", async function () {
  const text = `export const parseSymbol = (raw: string) =>
  raw.trim();
`;
  assert.deepEqual(await definitionsOf({ file: FILE, name: "parseSymbol" }, { text }), {
    ok: true,
    spans: [{ start: 1, end: 2 }],
  });
});

test("definitionsOf gives one span per overload signature and implementation, in source order", async function () {
  const text = `export function build(a: string): string;
export function build(a: number): number;
export function build(a: string | number) {
  return a;
}
`;
  assert.deepEqual(await definitionsOf({ file: FILE, name: "build" }, { text }), {
    ok: true,
    spans: [
      { start: 1, end: 1 },
      { start: 2, end: 2 },
      { start: 3, end: 5 },
    ],
  });
});

test("definitionsOf gives a span for a function and for a namespace merged with it", async function () {
  const text = `export function build(): number {
  return 1;
}

export namespace build {
  export const version = 2;
}
`;
  assert.deepEqual(await definitionsOf({ file: FILE, name: "build" }, { text }), {
    ok: true,
    spans: [
      { start: 1, end: 3 },
      { start: 5, end: 7 },
    ],
  });
});

test("definitionsOf does not count a class member with the same name as a top-level entity", async function () {
  const text = `export class Cli {
  parseSymbol(raw: string): string {
    return raw;
  }
}

export function parseSymbol(raw: string): string {
  return raw;
}
`;
  assert.deepEqual(await definitionsOf({ file: FILE, name: "parseSymbol" }, { text }), {
    ok: true,
    spans: [{ start: 7, end: 9 }],
  });
});

test("definitionsOf does not count a nested function with the same name as a top-level entity", async function () {
  const text = `export function outer(): string {
  function parseSymbol(): string {
    return "inner";
  }
  return parseSymbol();
}

export function parseSymbol(): string {
  return "top";
}
`;
  assert.deepEqual(await definitionsOf({ file: FILE, name: "parseSymbol" }, { text }), {
    ok: true,
    spans: [{ start: 8, end: 10 }],
  });
});

test("definitionsOf refuses a file no grammar covers", async function () {
  assert.deepEqual(await definitionsOf({ file: "docs/usage.md", name: "parseSymbol" }, { text: "# Usage\n" }), {
    ok: false,
    message: "--symbol docs/usage.md: sarhad does not parse this kind of file",
  });
});

test("definitionsOf refuses a name with no top-level entity, even a prefix of an existing one", async function () {
  const text = "export function parseSymbolCache(): void {}\n";
  assert.deepEqual(await definitionsOf({ file: FILE, name: "parseSymbol" }, { text }), {
    ok: false,
    message: "--symbol src/callers/symbol.ts::parseSymbol: src/callers/symbol.ts has no top-level parseSymbol",
  });
});

test("definitionsOf refuses a name that only a class member has", async function () {
  const text = "export class Cli {\n  parseSymbol(): void {}\n}\n";
  assert.deepEqual(await definitionsOf({ file: FILE, name: "parseSymbol" }, { text }), {
    ok: false,
    message: "--symbol src/callers/symbol.ts::parseSymbol: src/callers/symbol.ts has no top-level parseSymbol",
  });
});
