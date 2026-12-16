import { test } from "node:test";
import assert from "node:assert/strict";
import { HELP } from "./args.ts";

/** Returns the help text of the --out entry, from its flag up to the --name entry. */
function outEntry(help: string): string {
  const start = help.indexOf("--out <dir>");
  const end = help.indexOf("--name <prefix>", start);
  assert.ok(start >= 0 && end > start, help);
  return help.slice(start, end);
}

test("help --out entry does not name the unprefixed chunk-NN files", () => {
  assert.ok(!outEntry(HELP).includes("chunk-NN"), outEntry(HELP));
});

test("help --out entry names the chunk files by the --name prefix", () => {
  assert.ok(outEntry(HELP).includes("<prefix>-NN"), outEntry(HELP));
});
