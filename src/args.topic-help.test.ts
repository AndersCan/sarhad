// Topic help: `sarhad <command> --help` and `sarhad split <mode> --help` print that command's part of HELP.
import { HELP, helpText, parseArgs } from "./args.ts";
import type { HelpTopic } from "./args.ts";
import { test } from "node:test";
import assert from "node:assert/strict";

const TOPICS: HelpTopic[] = ["start", "check", "rebase", "scopes", "split", "split review", "split conflict", "split implement", "split callers"];
const longestHelpLine = Math.max(...HELP.split("\n").map((line) => line.length));
const HELP_LINES = new Set(HELP.split("\n"));

test("helpText() equals HELP", () => {
  assert.equal(helpText(), HELP);
});

test("every topic's body lines occur verbatim in HELP", () => {
  for (const topic of TOPICS) {
    const lines = helpText(topic).split("\n");
    const footer = lines.findIndex((line) => line.startsWith("every command, the exit status"));
    assert.ok(footer > 0, `${topic} has the footer`);
    const inside = lines.slice(1, footer);
    const body = inside.filter((line) => line !== "" && line !== "options:" && !line.startsWith("<repo> is ") && !line.startsWith("Default: the current directory"));
    for (const line of body) {
      assert.ok(HELP_LINES.has(line), `${topic} line is not in HELP: ${line}`);
    }
  }
});

test("parseArgs: a command's --help names its topic; the general help has no topic key", () => {
  assert.deepEqual(parseArgs(["check", "--help"]), { ok: true, cmd: { kind: "help", topic: "check" } });
  assert.deepEqual(parseArgs(["split", "conflict", "--help"]), { ok: true, cmd: { kind: "help", topic: "split conflict" } });
  assert.deepEqual(parseArgs(["split", "--max-tokens", "5", "callers", "-h"]), { ok: true, cmd: { kind: "help", topic: "split callers" } });
  assert.deepEqual(parseArgs(["split", "nope", "--help"]), { ok: true, cmd: { kind: "help", topic: "split" } });
  assert.deepEqual(parseArgs(["bogus", "--help"]), { ok: true, cmd: { kind: "help" } });
  assert.deepEqual(parseArgs(["--help"]), { ok: true, cmd: { kind: "help" } });
});

test("split conflict help: its usage line, its block, and nothing from other modes", () => {
  const help = helpText("split conflict");
  const lines = help.split("\n");
  assert.equal(lines[0], "usage: sarhad split conflict [<repo>] --max-tokens <n> [--path <glob>]... [--out <dir>] [--name <prefix>] [--json]");
  assert.ok(help.includes("conflict   each conflict block"));
  for (const absent of ["--base", "--tiers", "--symbol", "--match", "review ", "callers ", "--replan", "exit status:"]) {
    assert.ok(!help.includes(absent), `split conflict help must not contain ${absent}`);
  }
  assert.ok(help.includes("--max-tokens <n>"));
  assert.ok(help.includes("--name <prefix>"));
  assert.ok(help.endsWith("every command, the exit status and --version: sarhad --help\n"));
});

test("split implement help offers --match <regex>; its usage line says so", () => {
  const help = helpText("split implement");
  assert.ok(help.split("\n")[0].includes("[--match <regex>]..."));
  assert.ok(help.includes("--match <regex>"));
});

test("start help offers --replan and --keep-base, not --json or --max-tokens", () => {
  const help = helpText("start");
  assert.ok(help.includes("--replan"));
  assert.ok(help.includes("--keep-base"));
  assert.ok(!help.includes("--json"));
  assert.ok(!help.includes("--max-tokens"));
});

test("split callers help offers --symbol, not --base", () => {
  const help = helpText("split callers");
  assert.ok(help.includes("--symbol"));
  assert.ok(!help.includes("--base"));
});

test("every topic's help starts with a usage line and fits the width of HELP", () => {
  for (const topic of TOPICS) {
    const help = helpText(topic);
    assert.ok(help.startsWith("usage: sarhad "), `${topic} starts with its usage line`);
    for (const line of help.split("\n").slice(1)) {
      assert.ok(line.length <= longestHelpLine, `${topic} line longer than HELP's longest: ${line}`);
    }
  }
});
