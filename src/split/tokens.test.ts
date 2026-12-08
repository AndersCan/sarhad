import { test } from "node:test";
import assert from "node:assert/strict";
import { estimateTokens } from "./tokens.ts";

test("empty string costs 0", function () {
  assert.equal(estimateTokens(""), 0);
});

test("a single space costs 0 and a newline costs 1", function () {
  assert.equal(estimateTokens(" "), 0);
  assert.equal(estimateTokens("\n"), 1);
});

test("a word costs one token per four letters, rounded up", function () {
  assert.equal(estimateTokens("abcd"), 1);
  assert.equal(estimateTokens("abcde"), 2);
});

test("a digit run costs one token per three digits, rounded up", function () {
  assert.equal(estimateTokens("123"), 1);
  assert.equal(estimateTokens("1234"), 2);
  assert.equal(estimateTokens("1234567"), 3);
});

test("each symbol costs one token", function () {
  assert.equal(estimateTokens("{"), 1);
  assert.equal(estimateTokens("{}();"), 5);
});

test("a TypeScript snippet lands between length/5 and length/2.5", function () {
  const snippet = [
    "import { readFile } from \"node:fs/promises\";",
    "",
    "export interface Config {",
    "  root: string;",
    "  limit: number;",
    "  verbose?: boolean;",
    "}",
    "",
    "export async function loadConfig(path: string): Promise<Config> {",
    "  const raw = await readFile(path, \"utf8\");",
    "  const parsed = JSON.parse(raw) as Partial<Config>;",
    "  if (!parsed.root) throw new Error(\"missing root\");",
    "  return {",
    "    root: parsed.root,",
    "    limit: parsed.limit ?? 100,",
    "    verbose: parsed.verbose ?? false,",
    "  };",
    "}",
    "",
    "export function describe(config: Config): string {",
    "  return `${config.root}:${config.limit}`;",
    "}",
    "",
  ].join("\n");
  const tokens = estimateTokens(snippet);
  assert.ok(tokens >= snippet.length / 5, `tokens ${tokens} below length/5`);
  assert.ok(tokens <= snippet.length / 2.5, `tokens ${tokens} above length/2.5`);
});
