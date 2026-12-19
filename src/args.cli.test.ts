import { HELP, parseArgs, USAGE } from "./args.ts";
import { test } from "node:test";
import assert from "node:assert/strict";

interface UsageErrorOptions {
  usage: string;
}

function usageError(message: string, options: UsageErrorOptions) {
  return { ok: false, error: { message, usage: options.usage } };
}

test("parseArgs: help and version win over everything else", () => {
  assert.deepEqual(parseArgs(["--help"]), { ok: true, cmd: { kind: "help" } });
  assert.deepEqual(parseArgs(["-h"]), { ok: true, cmd: { kind: "help" } });
  assert.deepEqual(parseArgs(["check", "--help"]), { ok: true, cmd: { kind: "help", topic: "check" } });
  assert.deepEqual(parseArgs(["--version"]), { ok: true, cmd: { kind: "version" } });
  assert.deepEqual(parseArgs(["bogus", "--version"]), { ok: true, cmd: { kind: "version" } });
});

test("parseArgs: usage errors name the problem and the usage line", () => {
  assert.deepEqual(parseArgs(["bogus"]), usageError('unknown command "bogus"', { usage: USAGE.general }));
  assert.deepEqual(parseArgs(["check", "--jsn"]), usageError('unknown option "--jsn" for check', { usage: USAGE.check }));
  assert.deepEqual(parseArgs(["start", "--json"]), usageError('unknown option "--json" for start', { usage: USAGE.start }));
  assert.deepEqual(parseArgs(["--jsn"]), usageError('unknown option "--jsn"', { usage: USAGE.general }));
  assert.deepEqual(parseArgs(["check", "a", "b"]), usageError('check takes one <repo>; extra argument "b"', { usage: USAGE.check }));
  assert.deepEqual(parseArgs(["--json"]), usageError("no command given", { usage: USAGE.general }));
  assert.deepEqual(parseArgs(["scopes", "--jsn"]), usageError('unknown option "--jsn" for scopes', { usage: USAGE.scopes }));
  assert.deepEqual(parseArgs(["--max-tokens", "2000", "--bogus", "split", "review"]), usageError('unknown option "--bogus" for split', { usage: USAGE.split }));
});

test("parseArgs: valid commands", () => {
  assert.deepEqual(parseArgs(["start"]), { ok: true, cmd: { kind: "start", repo: ".", replan: false, keepBase: false } });
  assert.deepEqual(parseArgs(["start", "r"]), { ok: true, cmd: { kind: "start", repo: "r", replan: false, keepBase: false } });
  assert.deepEqual(parseArgs(["check"]), { ok: true, cmd: { kind: "check", repo: ".", json: false } });
  assert.deepEqual(parseArgs(["check", "r", "--json"]), { ok: true, cmd: { kind: "check", repo: "r", json: true } });
  assert.deepEqual(parseArgs(["check", "--json", "r"]), { ok: true, cmd: { kind: "check", repo: "r", json: true } });
  assert.deepEqual(parseArgs(["scopes"]), { ok: true, cmd: { kind: "scopes", repo: ".", json: false } });
  assert.deepEqual(parseArgs(["scopes", "r", "--json"]), { ok: true, cmd: { kind: "scopes", repo: "r", json: true } });
});

test("a parse error that is not an unknown option is reported with the command's usage", () => {
  assert.deepEqual(parseArgs(["check", "--json=1"]), usageError("Option '--json' does not take an argument", { usage: USAGE.check }));
});

test("parseArgs: rebase takes <onto> then an optional <repo>", () => {
  assert.deepEqual(parseArgs(["rebase", "main"]), { ok: true, cmd: { kind: "rebase", onto: "main", repo: ".", handFix: [] } });
  assert.deepEqual(parseArgs(["rebase", "main", "r"]), { ok: true, cmd: { kind: "rebase", onto: "main", repo: "r", handFix: [] } });
  assert.deepEqual(parseArgs(["rebase"]), usageError("rebase needs <onto>: the commit the branch was rebased onto", { usage: USAGE.rebase }));
  assert.deepEqual(parseArgs(["rebase", "main", "r", "x"]), usageError('rebase takes one <repo>; extra argument "x"', { usage: USAGE.rebase }));
  assert.deepEqual(parseArgs(["rebase", "main", "--json"]), usageError('unknown option "--json" for rebase', { usage: USAGE.rebase }));
  assert.deepEqual(parseArgs(["rebase", "main", "--max-tokens", "9"]), usageError('unknown option "--max-tokens" for rebase', { usage: USAGE.rebase }));
  assert.deepEqual(parseArgs(["rebase", "main", "--hand-fix", "src/a.ts", "--hand-fix", "lib/"]), { ok: true, cmd: { kind: "rebase", onto: "main", repo: ".", handFix: ["src/a.ts", "lib/"] } });
  assert.deepEqual(parseArgs(["check", "--hand-fix", "src/a.ts"]), usageError('unknown option "--hand-fix" for check', { usage: USAGE.check }));
});

function refusal(message: string) {
  return { ok: false, error: { message, usage: USAGE.split } };
}

test("parseArgs: split callers takes --symbol as <file>::<name>", () => {
  assert.deepEqual(parseArgs(["split", "callers", "r", "--symbol", "src/git.ts::git", "--max-tokens", "500", "--out", "o"]),
    { ok: true, cmd: { kind: "split", mode: "callers", repo: "r", maxTokens: 500, json: false, paths: [], out: "o", symbol: { file: "src/git.ts", name: "git" } } });
});

test("parseArgs: split callers refuses a missing or malformed --symbol, and other modes refuse --symbol", () => {
  const argvs = [
    ["split", "callers", "--max-tokens", "9"],
    ["split", "callers", "--max-tokens", "9", "--symbol", ""],
    ["split", "callers", "--max-tokens", "9", "--symbol", "src/git.ts"],
    ["split", "implement", "--max-tokens", "9", "--symbol", "src/git.ts::git"],
  ];
  assert.deepEqual(argvs.map((argv) => parseArgs(argv)), [
    refusal("split callers needs --symbol <file>::<name>"),
    refusal("--symbol needs a value"),
    refusal('--symbol must be <file>::<name>, not "src/git.ts"'),
    refusal("--symbol is for split callers, not implement"),
  ]);
});

test("parseArgs: start takes --replan, and only start does", () => {
  assert.deepEqual(parseArgs(["start", "--replan"]), { ok: true, cmd: { kind: "start", repo: ".", replan: true, keepBase: false } });
  assert.deepEqual(parseArgs(["start", ".", "--replan"]), { ok: true, cmd: { kind: "start", repo: ".", replan: true, keepBase: false } });
  assert.deepEqual(parseArgs(["start", "--replan", "."]), { ok: true, cmd: { kind: "start", repo: ".", replan: true, keepBase: false } });
  assert.deepEqual(parseArgs(["start"]), { ok: true, cmd: { kind: "start", repo: ".", replan: false, keepBase: false } });
  assert.deepEqual(parseArgs(["check", "--replan"]), usageError('unknown option "--replan" for check', { usage: USAGE.check }));
  assert.deepEqual(parseArgs(["scopes", "--replan"]), usageError('unknown option "--replan" for scopes', { usage: USAGE.scopes }));
  assert.deepEqual(parseArgs(["rebase", "x", "--replan"]), usageError('unknown option "--replan" for rebase', { usage: USAGE.rebase }));
  assert.deepEqual(parseArgs(["split", "review", "--max-tokens", "9", "--replan"]), usageError('unknown option "--replan" for split', { usage: USAGE.split }));
});

test("parseArgs: start takes --keep-base, and only start does", () => {
  assert.deepEqual(parseArgs(["start", "--keep-base"]), { ok: true, cmd: { kind: "start", repo: ".", replan: false, keepBase: true } });
  assert.deepEqual(parseArgs(["start", "--keep-base", "--replan", "."]), { ok: true, cmd: { kind: "start", repo: ".", replan: true, keepBase: true } });
  assert.deepEqual(parseArgs(["check", "--keep-base"]), usageError('unknown option "--keep-base" for check', { usage: USAGE.check }));
  assert.deepEqual(parseArgs(["split", "review", "--max-tokens", "9", "--keep-base"]), usageError('unknown option "--keep-base" for split', { usage: USAGE.split }));
});

test("help mentions --replan", () => {
  assert.ok(HELP.includes("--replan"), HELP);
});
