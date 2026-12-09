import { definitionsOf, parseSymbol } from "./symbol.ts";
import assert from "node:assert/strict";
import { test } from "node:test";

const FILE = "src/callers/symbol.ts";

test("parseSymbol splits at the first :: into file and name", function () {
  assert.deepEqual(parseSymbol("src/a.ts::run"), { ok: true, symbol: { file: "src/a.ts", name: "run" } });
});

test("parseSymbol refuses a name that is empty after the separator", function () {
  assert.deepEqual(parseSymbol("src/a.ts::"), {
    ok: false,
    message: `--symbol must be <file>::<name>, not "src/a.ts::"`,
  });
});

test("parseSymbol refuses a value that is only the separator", function () {
  assert.deepEqual(parseSymbol("::"), { ok: false, message: `--symbol must be <file>::<name>, not "::"` });
});

test("parseSymbol refuses an empty value", function () {
  assert.deepEqual(parseSymbol(""), { ok: false, message: `--symbol must be <file>::<name>, not ""` });
});

test("parseSymbol accepts an identifier that holds combining marks, as TypeScript and Python do", function () {
  // न म स ् त े: the virama (U+094D) and the vowel sign (U+0947) are combining marks, valid after the first character.
  assert.deepEqual(parseSymbol("src/a.ts::नमस्ते"), {
    ok: true,
    symbol: { file: "src/a.ts", name: "नमस्ते" },
  });
});

test("parseSymbol refuses a name with a dash", function () {
  assert.deepEqual(parseSymbol("src/a.ts::run-all"), {
    ok: false,
    message: `--symbol must be <file>::<name>, not "src/a.ts::run-all"`,
  });
});

test("definitionsOf gives the span of a top-level function among other code", async function () {
  const text = `import { x } from "y";

export function run(): void {
  x();
}
`;
  assert.deepEqual(await definitionsOf({ file: "src/a.ts", name: "run" }, { text }), {
    ok: true,
    spans: [{ start: 3, end: 5 }],
  });
});

test("definitionsOf ignores a top-level entity whose name differs", async function () {
  const text = "export function runAll(): void {}\nexport function run(): void {}\n";
  assert.deepEqual(await definitionsOf({ file: "src/a.ts", name: "run" }, { text }), {
    ok: true,
    spans: [{ start: 2, end: 2 }],
  });
});

test("definitionsOf refuses <top-level> even though a file has top-level code", async function () {
  const text = `import { x } from "y";\nx();\n`;
  assert.deepEqual(await definitionsOf({ file: FILE, name: "<top-level>" }, { text }), {
    ok: false,
    message: `--symbol ${FILE}::<top-level>: ${FILE} has no top-level <top-level>`,
  });
});

test("definitionsOf refuses a file with no grammar before looking for the name", async function () {
  assert.deepEqual(await definitionsOf({ file: "notes/todo.txt", name: "run" }, { text: "run\n" }), {
    ok: false,
    message: "--symbol notes/todo.txt: sarhad does not parse this kind of file",
  });
});

test("definitionsOf refuses a file that defines the name only inside a function", async function () {
  const text = `export function outer(): void {
  function run(): void {}
}
`;
  assert.deepEqual(await definitionsOf({ file: "src/a.ts", name: "run" }, { text }), {
    ok: false,
    message: `--symbol src/a.ts::run: src/a.ts has no top-level run`,
  });
});
