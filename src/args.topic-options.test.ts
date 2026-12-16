// Review: a topic's options section and its usage line name the same flags.
import { helpText, USAGE } from "./args.ts";
import { test } from "node:test";
import assert from "node:assert/strict";

const TOPICS = ["start", "check", "rebase", "scopes", "split", "split review", "split conflict", "split implement", "split callers"] as const;
function flagsOf(text: string) {
  return new Set([...text.matchAll(/(?<![\w-])--[a-z][a-z-]*/g)].map((m) => m[0]));
}

test("review: each topic's options section lists exactly its usage line's flags plus --help", () => {
  for (const topic of TOPICS) {
    const help = helpText(topic);
    const options = help.slice(help.indexOf("\noptions:\n"), help.indexOf("\n<repo> is"));
    const listed = new Set([...options.matchAll(/^  (?:-h, )?(--[a-z-]+)/gm)].map((m) => m[1]));
    const usage = flagsOf(USAGE[topic]);
    usage.add("--help");
    assert.deepEqual([...listed].sort(), [...usage].sort(), `${topic}: options section and usage line disagree`);
  }
});
