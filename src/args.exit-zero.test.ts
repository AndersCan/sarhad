import { strict as assert } from "node:assert";
import { test } from "node:test";
import { HELP } from "./args.ts";

/** Returns the collapsed text of the exit status "0" entry, from its "  0  " marker up to the "  1  " marker. */
function exitZeroEntry(help: string): string {
  const section = help.indexOf("exit status:");
  const start = help.indexOf("  0  ", section);
  const end = help.indexOf("  1  ", start);
  return help.slice(start, end).replace(/\s+/g, " ");
}

test("the exit 0 entry requires no scope ERROR, as check exits 1 on one", () => {
  assert.match(exitZeroEntry(HELP), /scope ERROR/);
});
