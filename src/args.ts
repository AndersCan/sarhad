// Pure argument parsing for the sarhad CLI: no output, so each rule is checked on data.
import { parseArgs as nodeParseArgs } from "node:util";

export type Command =
  | { kind: "help" }
  | { kind: "version" }
  | { kind: "start"; repo: string }
  | { kind: "check"; repo: string; json: boolean }
  | { kind: "scopes"; repo: string; json: boolean };
export type UsageError = { message: string; usage: string };
export type Parsed = { ok: true; cmd: Command } | { ok: false; error: UsageError };

export const USAGE = {
  general: "usage: sarhad start [<repo>] | sarhad check [<repo>] [--json] | sarhad scopes [<repo>] [--json]",
  start: "usage: sarhad start [<repo>]",
  check: "usage: sarhad check [<repo>] [--json]",
  scopes: "usage: sarhad scopes [<repo>] [--json]",
};

export const HELP = `usage: sarhad <command> [<repo>] [options]

Report what parallel coding agents changed in one working tree, entity by
entity, and flag every change that no agent's scope allows.

commands:
  scopes   check the scopes against each other before the agents work:
           ERROR when two agents may edit the same entity or an any scope
           overlaps another; WARN when two may add to one file, or a glob
           matches no tracked file (an exact path in an existing folder
           is taken as a file still to be created, so no WARN)
  start    record the base commit and check it once; run before the agents
           work (prints the scopes findings too, without failing)
  check    report what changed since the base; run after each batch of edits

options:
  --json       check and scopes: print the report as JSON on stdout
  -h, --help   show this help and exit
  --version    print the version and exit

<repo> is a path inside a git repository with at least one commit.
Default: the current directory. Scopes are read from <repo>/.scopes/*.yaml.

exit status:
  0  done, or check found no CREEP and no new compiler errors, or scopes
     found no ERROR
  1  check found CREEP or new compiler errors, or scopes found an ERROR
  2  usage error, or the command could not run
`;

const COMMANDS = ["start", "check", "scopes"];

type Flags = { json: boolean; positionals: string[] };
type Raw = { ok: true; parsed: ReturnType<typeof nodeParseArgs> } | { ok: false; message: string };
type Broken = { word: string | undefined; unknownOption: string | undefined; message: string };

// The one unsafe call: node:util throws on an unknown option, and that comes back as a value.
function unsafeNodeParse(argv: string[]): Raw {
  try {
    return { ok: true, parsed: nodeParseArgs({ args: argv, options: { json: { type: "boolean" } }, strict: true, allowPositionals: true }) };
  } catch (error: unknown) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) };
  }
}

function unknownOptionOf(message: string): string | undefined {
  return /Unknown option '([^']+)'/.exec(message)?.[1];
}

function usageOf(name: string | undefined): string {
  if (name === "start") return USAGE.start;
  if (name === "check") return USAGE.check;
  if (name === "scopes") return USAGE.scopes;
  return USAGE.general;
}

function brokenArgs(broken: Broken): Parsed {
  const isUnknownCommand = broken.word !== undefined && !COMMANDS.includes(broken.word);
  if (isUnknownCommand) return { ok: false, error: { message: `unknown command "${broken.word}"`, usage: USAGE.general } };
  if (broken.unknownOption === undefined) return { ok: false, error: { message: broken.message, usage: usageOf(broken.word) } };
  if (broken.word === undefined) return { ok: false, error: { message: `unknown option "${broken.unknownOption}"`, usage: USAGE.general } };
  return { ok: false, error: { message: `unknown option "${broken.unknownOption}" for ${broken.word}`, usage: usageOf(broken.word) } };
}

function commandOf(flags: Flags): Parsed {
  const [name, ...rest] = flags.positionals;
  if (name === undefined) return { ok: false, error: { message: "no command given", usage: USAGE.general } };
  if (!COMMANDS.includes(name)) return { ok: false, error: { message: `unknown command "${name}"`, usage: USAGE.general } };
  const isStart = name === "start";
  if (isStart && flags.json) return { ok: false, error: { message: `unknown option "--json" for start`, usage: USAGE.start } };
  if (rest.length > 1) return { ok: false, error: { message: `${name} takes one <repo>; extra argument "${rest[1]}"`, usage: usageOf(name) } };
  const repo = rest[0] ?? ".";
  if (isStart) return { ok: true, cmd: { kind: "start", repo } };
  return { ok: true, cmd: { kind: name === "scopes" ? "scopes" : "check", repo, json: flags.json } };
}

/** argv = process.argv.slice(2). Help and version win over every other argument. */
export function parseArgs(argv: string[]): Parsed {
  // A bare `sarhad` is a usage error, so a gate that runs it without a command fails rather than passes.
  if (argv.length === 0) return { ok: false, error: { message: "no command given", usage: USAGE.general } };
  if (argv.includes("--help") || argv.includes("-h")) return { ok: true, cmd: { kind: "help" } };
  if (argv.includes("--version")) return { ok: true, cmd: { kind: "version" } };
  const word = argv.find((arg) => !arg.startsWith("-"));
  const raw = unsafeNodeParse(argv);
  if (!raw.ok) return brokenArgs({ word, unknownOption: unknownOptionOf(raw.message), message: raw.message.split("\n")[0] });
  return commandOf({ json: raw.parsed.values.json === true, positionals: raw.parsed.positionals });
}
