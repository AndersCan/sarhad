// Review checks for the help fixes: the --out entry, one-word topic words and the exit-status lines.
import assert from "node:assert/strict";
import { test } from "node:test";
import { HELP, helpText, type HelpTopic, parseArgs } from "./args.ts";

/** The --out entry of a help text, from its flag to the --name entry, with line breaks folded to single spaces. */
function outEntryOf(help: string): string {
  const options = help.indexOf("options:");
  const start = help.indexOf("--out <dir>", options);
  const end = help.indexOf("--name <prefix>", options);
  return help.slice(start, end).replace(/\s+/g, " ");
}

/** The exit-status section of the general help, with line breaks folded to single spaces. */
function exitSectionOf(help: string): string {
  return help.slice(help.indexOf("exit status:")).replace(/\s+/g, " ");
}

test("one argument 'split review' with --help gives the general help, as an unknown word does", () => {
  assert.deepEqual(parseArgs(["split review", "--help"]), { ok: true, cmd: { kind: "help" } });
});

test("help-word routing: split review, split, review and split bogus resolve as expected", () => {
  const cases: [string[], HelpTopic | undefined][] = [
    [["split", "review", "--help"], "split review"],
    [["split", "--help"], "split"],
    [["review", "--help"], undefined],
    [["--help", "split", "review"], "split review"],
    [["split", "--max-tokens", "5", "review", "--help"], "split review"],
    [["--", "split", "review", "--help"], "split review"],
    [["split", "bogus", "--help"], "split"],
    [["bogus", "--help"], undefined],
  ];
  for (const [argv, topic] of cases) {
    const expected = topic === undefined ? { ok: true, cmd: { kind: "help" } } : { ok: true, cmd: { kind: "help", topic } };
    assert.deepEqual(parseArgs(argv), expected, JSON.stringify(argv));
  }
});

test("split review --help: the --out entry names <prefix>-NN files", () => {
  assert.ok(outEntryOf(helpText("split review")).includes("write <prefix>-NN.md per chunk"), outEntryOf(helpText("split review")));
});

test("split --help and split conflict --help: the --out yaml clause names conflict, which writes a scope", () => {
  for (const topic of ["split", "split conflict"] as const) {
    const entry = outEntryOf(helpText(topic));
    const clause = entry.slice(entry.indexOf("(") + 1, entry.indexOf("<prefix>-NN.yaml"));
    assert.ok(clause.includes("conflict"), clause);
  }
});

test("the --name entry says a run removes only the files of its own prefix", () => {
  assert.ok(helpText("split review").replace(/\s+/g, " ").includes("a run removes only the files of its own prefix"));
});

test("exit status: the 0 and 1 lines name the same conditions as the check and scopes exits", () => {
  const section = exitSectionOf(HELP);
  assert.ok(section.includes("0 done, or check found no CREEP, no new compiler errors and no scope ERROR on a file the base does not hold yet, or scopes found no ERROR"), section);
  assert.ok(section.includes("1 check found CREEP, new compiler errors or a scope ERROR on a file the base does not hold yet, or scopes found an ERROR"), section);
});
