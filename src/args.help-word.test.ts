// A command word the parser rejects gets the general help under --help, even when it contains a topic name with a space.
import { parseArgs } from "./args.ts";
import { test } from "node:test";
import assert from "node:assert/strict";

test("parseArgs: one argument 'split review' with --help gives the same result as an unknown word", () => {
  assert.deepEqual(parseArgs(["split review", "--help"]), parseArgs(["bogus", "--help"]));
});

test("parseArgs: split and review as two arguments with --help still name the split review topic", () => {
  assert.deepEqual(parseArgs(["split", "review", "--help"]), { ok: true, cmd: { kind: "help", topic: "split review" } });
});
