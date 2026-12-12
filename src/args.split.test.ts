import { HELP, parseArgs, USAGE } from "./args.ts";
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

test("parseArgs: after --, the command word is what an unknown option is blamed against", () => {
  // After --, "--json" is a positional: the command word, so it is an unknown command.
  assert.deepEqual(parseArgs(["--bogus", "--", "--json"]), { ok: false, error: { message: 'unknown command "--json"', usage: USAGE.general } });
});

test("split --help: implement covers untracked files too", () => {
  assert.match(HELP, /implement {2}tracked and untracked files/);
});
