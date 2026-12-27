import { helpText, parseArgs, USAGE } from "./args.ts";
import assert from "node:assert/strict";
import { test } from "node:test";

test("parseArgs: split implement --fanout parses to a number, given --out", () => {
  assert.deepEqual(parseArgs(["split", "implement", "--max-tokens", "9", "--out", "o", "--fanout", "2"]),
    { ok: true, cmd: { kind: "split", mode: "implement", repo: ".", maxTokens: 9, json: false, paths: [], out: "o", fanout: 2 } });
  assert.deepEqual(parseArgs(["split", "implement", "--max-tokens", "9", "--out", "o", "--fanout", "17"]),
    { ok: true, cmd: { kind: "split", mode: "implement", repo: ".", maxTokens: 9, json: false, paths: [], out: "o", fanout: 17 } });
});

test("parseArgs: split implement without --fanout has no fanout", () => {
  assert.deepEqual(parseArgs(["split", "implement", "--max-tokens", "9", "--out", "o"]),
    { ok: true, cmd: { kind: "split", mode: "implement", repo: ".", maxTokens: 9, json: false, paths: [], out: "o" } });
});

test("parseArgs: --fanout is refused without --out", () => {
  assert.deepEqual(parseArgs(["split", "implement", "--max-tokens", "9", "--fanout", "2"]),
    { ok: false, error: { message: "--fanout is for --out; give --out <dir> too", usage: USAGE.split } });
});

test("parseArgs: --fanout is refused on the other split modes", () => {
  const cases: string[][] = [
    ["split", "review", "--max-tokens", "9", "--out", "o", "--fanout", "2"],
    ["split", "conflict", "--max-tokens", "9", "--out", "o", "--fanout", "2"],
    ["split", "callers", "--max-tokens", "9", "--symbol", "f.ts::g", "--out", "o", "--fanout", "2"],
  ];
  for (const argv of cases) {
    const parsed = parseArgs(argv);
    assert.equal(parsed.ok, false, argv.join(" "));
    assert.match(parsed.ok ? "" : parsed.error.message, /--fanout/, argv.join(" "));
    assert.equal(parsed.ok ? undefined : parsed.error.usage, USAGE.split, argv.join(" "));
  }
});

test("parseArgs: check refuses --fanout as an unknown option", () => {
  assert.deepEqual(parseArgs(["check", "--fanout", "2"]),
    { ok: false, error: { message: 'unknown option "--fanout" for check', usage: USAGE.check } });
});

test("parseArgs: --fanout refuses 0, 1, 1.5, abc and an empty value", () => {
  for (const fanoutText of ["0", "1", "1.5", "abc", ""]) {
    const parsed = parseArgs(["split", "implement", "--max-tokens", "9", "--out", "o", "--fanout", fanoutText]);
    assert.equal(parsed.ok, false, JSON.stringify(fanoutText));
    assert.match(parsed.ok ? "" : parsed.error.message, /--fanout/, JSON.stringify(fanoutText));
    assert.equal(parsed.ok ? undefined : parsed.error.usage, USAGE.split, JSON.stringify(fanoutText));
  }
});

test("split implement --help shows --fanout; split review --help does not", () => {
  assert.match(helpText("split implement"), /--fanout <n>/);
  assert.doesNotMatch(helpText("split review"), /--fanout/);
  assert.deepEqual(parseArgs(["split", "implement", "--help"]), { ok: true, cmd: { kind: "help", topic: "split implement" } });
  assert.deepEqual(parseArgs(["split", "review", "--help"]), { ok: true, cmd: { kind: "help", topic: "split review" } });
});
