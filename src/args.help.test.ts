import { test } from "node:test";
import assert from "node:assert/strict";
import { HELP, USAGE } from "./args.ts";

test("help names --name <prefix> for split --out", () => {
  assert.ok(HELP.includes("--name <prefix>"), HELP);
});

test("help says scope files come from the repository root .scopes/", () => {
  assert.ok(HELP.includes("Scopes are read from the root .scopes/*.yaml"), HELP);
  assert.ok(!HELP.includes("<repo>/.scopes"), HELP);
});

test("help says a dotted scope file nests and a later start may add layers", () => {
  assert.ok(HELP.includes("a.b.yaml must stay inside a.yaml,"), HELP);
  assert.ok(HELP.includes("and a.yaml must exist"), HELP);
  assert.ok(HELP.includes("recorded scope, even with edits pending, and exits 2 otherwise"), HELP);
});

test("help names split implement --match and what it selects", () => {
  assert.ok(HELP.includes("--match <regex>   split implement: only top-level entities whose text"), HELP);
  assert.ok(USAGE.split.includes("[--match <regex>]..."), USAGE.split);
});
