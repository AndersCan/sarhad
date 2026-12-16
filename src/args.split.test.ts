import { HELP, parseArgs, USAGE } from "./args.ts";
import { nameFindings } from "./nest/names.ts";
import assert from "node:assert/strict";
import { test } from "node:test";

test("parseArgs: split takes a mode, a repo and its options", () => {
  assert.deepEqual(parseArgs(["split", "review", "--max-tokens", "8000"]),
    { ok: true, cmd: { kind: "split", mode: "review", repo: ".", maxTokens: 8000, json: false, paths: [] } });
  assert.deepEqual(parseArgs(["split", "implement", "r", "--max-tokens", "500", "--path", "src/**", "--path", "lib/*.ts", "--out", "o", "--json"]),
    { ok: true, cmd: { kind: "split", mode: "implement", repo: "r", maxTokens: 500, json: true, paths: ["src/**", "lib/*.ts"], out: "o" } });
  assert.deepEqual(parseArgs(["split", "review", "--max-tokens", "900", "--base", "main", "--tiers", "t.yaml"]),
    { ok: true, cmd: { kind: "split", mode: "review", repo: ".", maxTokens: 900, json: false, paths: [], base: "main", tiers: "t.yaml" } });
});

test("parseArgs: split refuses what it cannot run", () => {
  const refusals: [string[], string][] = [
    [["split", "--max-tokens", "9"], "split needs a mode: review, conflict, implement or callers"],
    [["split", "merge", "--max-tokens", "9"], 'unknown split mode "merge" (use review, conflict, implement or callers)'],
    [["split", "review"], "split needs --max-tokens <n>"],
    [["split", "review", "--max-tokens", "1e3"], '--max-tokens must be a positive whole number, not "1e3"'],
    [["split", "review", "--max-tokens", "0"], '--max-tokens must be a positive whole number, not "0"'],
    [["split", "review", "--max-tokens", "9".repeat(400)], `--max-tokens must be at most ${Number.MAX_SAFE_INTEGER}`],
    [["split", "conflict", "--max-tokens", "9", "--base", "main"], "--base is for split review, not conflict"],
    [["split", "implement", "--max-tokens", "9", "--tiers", "t.yaml"], "--tiers is for split review, not implement"],
    [["split", "review", "a", "b", "--max-tokens", "9"], 'split takes one <repo>; extra argument "b"'],
  ];
  for (const [argv, message] of refusals) assert.deepEqual(parseArgs(argv), { ok: false, error: { message, usage: USAGE.split } });
  assert.deepEqual(parseArgs(["check", "--max-tokens", "9"]), { ok: false, error: { message: 'unknown option "--max-tokens" for check', usage: USAGE.check } });
});

test("parseArgs: split --name sets the chunk file prefix, only when given", () => {
  assert.deepEqual(parseArgs(["split", "implement", "--max-tokens", "9", "--name", "impl", "--out", "o"]),
    { ok: true, cmd: { kind: "split", mode: "implement", repo: ".", maxTokens: 9, json: false, paths: [], out: "o", name: "impl" } });
  assert.deepEqual(parseArgs(["split", "implement", "--max-tokens", "9", "--out", "o"]),
    { ok: true, cmd: { kind: "split", mode: "implement", repo: ".", maxTokens: 9, json: false, paths: [], out: "o" } });
  for (const name of ["impl.calls", "a_b-c", "X9", "a.b.c.d.e.f.g.h.i"]) {
    assert.deepEqual(parseArgs(["split", "callers", "--max-tokens", "9", "--symbol", "f.ts::g", "--out", "o", "--name", name]),
      { ok: true, cmd: { kind: "split", mode: "callers", repo: ".", maxTokens: 9, json: false, paths: [], out: "o", name, symbol: { file: "f.ts", name: "g" } } });
  }
});

test("parseArgs: split --name refuses what it cannot name", () => {
  const usage = USAGE.split;
  function bad(prefix: string) {
    return `--name "${prefix}": use letters, digits, _ and -, with . between name parts; no / and no leading, trailing or double .`;
  }
  const refusals: [string[], string][] = [
    [["--name", "impl"], "--name is for --out; give --out <dir> too"],
    [["--name=", "--out", "o"], "--name needs a value"],
    [["--name", "a/b", "--out", "o"], bad("a/b")],
    [["--name", ".hidden", "--out", "o"], bad(".hidden")],
    [["--name", "a..b", "--out", "o"], bad("a..b")],
    [["--name", "a.", "--out", "o"], bad("a.")],
    [["--name=-x", "--out", "o"], bad("-x")],
    [["--name", "a b", "--out", "o"], bad("a b")],
    [["--name", "ä", "--out", "o"], bad("ä")],
    [["--name", "a.b.c.d.e.f.g.h.i.j.k", "--out", "o"], '--name "a.b.c.d.e.f.g.h.i.j.k": nests deeper than 10 levels'],
  ];
  for (const [extra, message] of refusals) {
    assert.deepEqual(parseArgs(["split", "implement", "--max-tokens", "9", ...extra]), { ok: false, error: { message, usage } }, extra.join(" "));
  }
});

test("parseArgs: --name is a split option only", () => {
  assert.deepEqual(parseArgs(["check", "--name", "impl"]), { ok: false, error: { message: 'unknown option "--name" for check', usage: USAGE.check } });
  assert.deepEqual(parseArgs(["start", "--name", "impl"]), { ok: false, error: { message: 'unknown option "--name" for start', usage: USAGE.start } });
});

test("parseArgs: after --, the command word is what an unknown option is blamed against", () => {
  // After --, "--json" is a positional: the command word, so it is an unknown command.
  assert.deepEqual(parseArgs(["--bogus", "--", "--json"]), { ok: false, error: { message: 'unknown command "--json"', usage: USAGE.general } });
});

test("split --help: implement covers untracked files too", () => {
  assert.match(HELP, /implement {2}tracked and untracked files/);
});

// A ten-part prefix gives ten-part agents (`-NN` adds no level), which names.ts accepts; split must take it too.
test("split --name takes a prefix whose chunk agents nest exactly MAX_LEVELS deep", () => {
  const prefix = "a.b.c.d.e.f.g.h.i.j";
  const parents = ["a", "a.b", "a.b.c", "a.b.c.d", "a.b.c.d.e", "a.b.c.d.e.f", "a.b.c.d.e.f.g", "a.b.c.d.e.f.g.h", "a.b.c.d.e.f.g.h.i"];
  assert.deepEqual(nameFindings([...parents, `${prefix}-01`]), [], "the chunk agent is a valid agent name");
  const parsed = parseArgs(["split", "implement", "--max-tokens", "9", "--out", "o", "--name", prefix]);
  assert.equal(parsed.ok, true, JSON.stringify(parsed));
});

test("parseArgs: split implement --match compiles each value as a multiline regex", () => {
  const parsed = parseArgs(["split", "implement", "--max-tokens", "500", "--match", "skeleton-notimplemented", "--match", "^\\s*// TODO"]);
  assert.ok(parsed.ok && parsed.cmd.kind === "split");
  assert.deepEqual(parsed.cmd.match, [/skeleton-notimplemented/m, /^\s*\/\/ TODO/m]);
});

test("parseArgs: --match is refused outside implement, empty, or when it does not compile", () => {
  const refusals: [string[], string][] = [
    [["split", "review", "--max-tokens", "9", "--match", "x"], "--match is for split implement, not review"],
    [["split", "implement", "--max-tokens", "9", "--match", ""], "--match needs a value"],
    [["split", "implement", "--max-tokens", "9", "--match", "a("], '--match "a(" is not a regular expression: Invalid regular expression: /a(/m: Unterminated group'],
  ];
  for (const [argv, message] of refusals) assert.deepEqual(parseArgs(argv), { ok: false, error: { message, usage: USAGE.split } });
});
