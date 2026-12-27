// Pure argument parsing for the sarhad CLI: no output, so each rule is checked on data.
import { parseArgs as nodeParseArgs } from "node:util";
import { parseSymbol } from "./callers/symbol.ts";
import { MAX_LEVELS } from "./nest/names.ts";
import type { SplitCommand } from "./split/command.ts";

export type Command =
  | { kind: "help"; topic?: HelpTopic }
  | { kind: "version" }
  | { kind: "start"; repo: string; replan: boolean; keepBase: boolean }
  | { kind: "rebase"; onto: string; repo: string }
  | { kind: "check"; repo: string; json: boolean }
  | { kind: "scopes"; repo: string; json: boolean }
  | ({ kind: "split" } & SplitCommand);
export type UsageError = { message: string; usage: string };
export type Parsed = { ok: true; cmd: Command } | { ok: false; error: UsageError };

export const USAGE = {
  general: "usage: sarhad start [<repo>] [--replan] [--keep-base] | sarhad check [<repo>] [--json] | sarhad rebase <onto> [<repo>] | sarhad scopes [<repo>] [--json] | sarhad split <review|conflict|implement|callers> [<repo>] --max-tokens <n>",
  start: "usage: sarhad start [<repo>] [--replan] [--keep-base]",
  check: "usage: sarhad check [<repo>] [--json]",
  rebase: "usage: sarhad rebase <onto> [<repo>]",
  scopes: "usage: sarhad scopes [<repo>] [--json]",
  split: "usage: sarhad split <review|conflict|implement|callers> [<repo>] --max-tokens <n> [--base <rev>] [--tiers <file>] [--symbol <file>::<name>] [--path <glob>]... [--match <regex>]... [--out <dir>] [--name <prefix>] [--fanout <n>] [--json]",
  "split review": "usage: sarhad split review [<repo>] --max-tokens <n> [--base <rev>] [--tiers <file>] [--path <glob>]... [--out <dir>] [--name <prefix>] [--json]",
  "split conflict": "usage: sarhad split conflict [<repo>] --max-tokens <n> [--path <glob>]... [--out <dir>] [--name <prefix>] [--json]",
  "split implement": "usage: sarhad split implement [<repo>] --max-tokens <n> [--path <glob>]... [--match <regex>]... [--out <dir>] [--name <prefix>] [--fanout <n>] [--json]",
  "split callers": "usage: sarhad split callers [<repo>] --max-tokens <n> --symbol <file>::<name> [--path <glob>]... [--out <dir>] [--name <prefix>] [--json]",
};

export type HelpTopic = "start" | "check" | "rebase" | "scopes" | "split" | "split review" | "split conflict" | "split implement" | "split callers";

const ALL_TOPICS: HelpTopic[] = ["start", "check", "rebase", "scopes", "split", "split review", "split conflict", "split implement", "split callers"];
const SPLIT_TOPICS: HelpTopic[] = ["split", "split review", "split conflict", "split implement", "split callers"];

// The "commands:" section, one entry per command. The general help prints every entry, in this order.
const COMMAND_ENTRIES: { topics: HelpTopic[]; text: string }[] = [
  { topics: ["scopes"], text: `  scopes   check the scopes against each other before the agents work:
           ERROR when two agents may edit the same entity or an any scope
           overlaps another; WARN when two may add to one file, or a glob
           matches no tracked file (an exact path in an existing folder
           is taken as a file still to be created, so no WARN, and so is a
           glob on a new folder inside a folder with tracked files). A dot in
           a scope file name nests it: a.b.yaml must stay inside a.yaml,
           and a.yaml must exist
` },
  { topics: ["start"], text: `  start    record the base commit and check it once; run before the agents
           work (prints the scopes findings too, without failing). Run
           again on the same base, it adds new scope files that widen no
           recorded scope, even with edits pending, and exits 2 otherwise;
           --replan discards the base's recorded scopes and records the
           scope files as they are now, printing the agents dropped, added
           and changed and every pending change whose claim changes; check
           then warns; run after HEAD moved past the base (a commit), start
           records a new base and warns when CREEP against the old one goes
           unreported; --keep-base keeps the recorded base instead and adds
           new scope files as layers, refusing one that would claim a change
           that is CREEP against it
` },
  { topics: ["check"], text: `  check    report what changed since the base; run after each batch of edits
` },
  { topics: ["rebase"], text: `  rebase   after the agents' commits were rebased onto <onto> (a commit
           that holds the base), move the base there, keeping the scopes
           recorded by start, so the commits it brings in are not CREEP
` },
  { topics: SPLIT_TOPICS, text: `  split    cut work into chunks of at most --max-tokens (an estimate, not a
           tokenizer count), one per agent:
` },
  { topics: ["split", "split review"], text: `             review     the diff from --base to the working tree, by hunk,
                        tiered high/mid/low; a chunk holds one tier
` },
  { topics: ["split", "split conflict"], text: `             conflict   each conflict block of the unmerged files
` },
  { topics: ["split", "split implement"], text: `             implement  tracked and untracked files, by top-level
                        entity; each chunk gets a .scopes rule (with
                        --match, only the matching entities, each with
                        the declarations of its file it names)
` },
  { topics: ["split", "split callers"], text: `             callers    the top-level code that calls or references
                        --symbol, as TypeScript's language server
                        resolves it, in file and line order; each chunk
                        gets a .scopes rule that allows exactly that code
` },
];

// The "options:" section, one entry per option. The general help prints every entry, in this order.
const OPTION_ENTRIES: { topics: HelpTopic[]; text: string }[] = [
  { topics: ["check", "scopes", ...SPLIT_TOPICS], text: `  --json       check, scopes and split: print the report as JSON on stdout
` },
  { topics: ["start"], text: `  --replan     start: replace the base's recorded scopes (see start)
` },
  { topics: ["start"], text: `  --keep-base  start: keep the recorded base though HEAD moved past it (see start)
` },
  { topics: SPLIT_TOPICS, text: `  --max-tokens <n>  split: the budget of one chunk, instructions included
` },
  { topics: ["split", "split review"], text: `  --base <rev>      split review: review what HEAD added since its merge base
                    with <rev> (default: uncommitted changes, against HEAD)
` },
  { topics: ["split", "split review"], text: `  --tiers <file>    split review: YAML with high/mid/low, each with paths
                    (globs that force the tier) and note (the instruction a
                    chunk of that tier carries)
` },
  { topics: ["split", "split callers"], text: `  --symbol <file>::<name>  split callers: the top-level entity whose call
                    sites to cut; <file> is a path from the repository's top
` },
  { topics: SPLIT_TOPICS, text: `  --path <glob>     split: only files matching; the glob matches the whole
                    path from the repository's top ('**/*.ts' for every
                    folder); repeat for more
` },
  { topics: ["split", "split implement"], text: `  --match <regex>   split implement: only top-level entities whose text
                    matches (a JavaScript regex, ^ and $ at line ends,
                    such as skeleton-notimplemented); the rest of their
                    files is context; repeat for more
` },
  { topics: SPLIT_TOPICS, text: `  --out <dir>       split: write <prefix>-NN.md per chunk (implement, callers
                    and conflict: and <prefix>-NN.yaml, a scope to copy into
                    .scopes/), first removing the files of that prefix a run
                    before left there
` },
  { topics: SPLIT_TOPICS, text: `  --name <prefix>   split --out: name the chunk files <prefix>-NN (default
                    chunk), so chunk sets from several splits can sit in one
                    .scopes/; a run removes only the files of its own prefix
` },
  { topics: ["split", "split implement"], text: `  --fanout <n>      split implement --out: when there are more than <n> chunks,
                    put them under orchestrators, as many levels as it takes
                    for each to lead at most <n> agents: <prefix>-01.md is
                    an orchestrator's brief and <prefix>-01.02.md an agent
                    it leads, each with its nested .yaml scope
` },
  { topics: ALL_TOPICS, text: `  -h, --help   show this help and exit
` },
  { topics: [], text: `  --version    print the version and exit
` },
];

const HELP_HEAD = `usage: sarhad <command> [<repo>] [options]

Report what parallel coding agents changed in one working tree, entity by
entity, and flag every change that no agent's scope allows.

`;

const REPO_NOTE = `<repo> is a path inside a git repository with at least one commit.
Default: the current directory. Scopes are read from the root .scopes/*.yaml.
`;

const GENERAL_TAIL = `
${REPO_NOTE}
exit status:
  0  done, or check found no CREEP, no new compiler errors and no scope
     ERROR on a file the base does not hold yet, or scopes found no ERROR
  1  check found CREEP, new compiler errors or a scope ERROR on a file
     the base does not hold yet, or scopes found an ERROR
  2  usage error, or the command could not run
`;

const TOPIC_TAIL = `
${REPO_NOTE}
every command, the exit status and --version: sarhad --help
`;

interface HelpEntry {
  topics: HelpTopic[];
  text: string;
}

interface HelpFilter {
  topic?: HelpTopic;
}

/** The entries' text in order; with a topic, only the entries that name it. */
function textsOf(entries: HelpEntry[], filter: HelpFilter = {}): string {
  let text = "";
  for (const entry of entries) {
    if (filter.topic === undefined || entry.topics.includes(filter.topic)) text += entry.text;
  }
  return text;
}

/** The help for a topic (a command, or a split mode), or the general help when there is no topic. */
export function helpText(topic?: HelpTopic): string {
  if (topic === undefined) {
    const commands = textsOf(COMMAND_ENTRIES);
    const options = textsOf(OPTION_ENTRIES);
    return `${HELP_HEAD}commands:\n${commands}\noptions:\n${options}${GENERAL_TAIL}`;
  }
  const commands = textsOf(COMMAND_ENTRIES, { topic });
  const options = textsOf(OPTION_ENTRIES, { topic });
  return `${USAGE[topic]}\n\n${commands}\noptions:\n${options}${TOPIC_TAIL}`;
}

export const HELP = helpText();

const COMMANDS = ["start", "check", "rebase", "scopes", "split"];
const SPLIT_MODES = ["review", "conflict", "implement", "callers"] as const;
// Every split option takes a value.
const SPLIT_OPTIONS = ["max-tokens", "base", "tiers", "path", "out", "symbol", "name", "match", "fanout"];

type Values = ReturnType<typeof nodeParseArgs>["values"];
type Flags = { json: boolean; replan: boolean; keepBase: boolean; positionals: string[]; values: Values };
type Raw = { ok: true; parsed: ReturnType<typeof nodeParseArgs> } | { ok: false; message: string };
type Broken = { word: string | undefined; unknownOption: string | undefined; message: string };

const NODE_OPTIONS = {
  json: { type: "boolean" }, replan: { type: "boolean" }, "keep-base": { type: "boolean" }, "max-tokens": { type: "string" }, base: { type: "string" },
  tiers: { type: "string" }, path: { type: "string", multiple: true }, match: { type: "string", multiple: true }, out: { type: "string" }, symbol: { type: "string" }, name: { type: "string" }, fanout: { type: "string" },
} as const;

// The one unsafe call: node:util throws on an unknown option, and that comes back as a value.
function unsafeNodeParse(argv: string[]): Raw {
  try {
    return { ok: true, parsed: nodeParseArgs({ args: argv, options: NODE_OPTIONS, strict: true, allowPositionals: true }) };
  } catch (error: unknown) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) };
  }
}

function unknownOptionOf(message: string): string | undefined {
  return /Unknown option '([^']+)'/.exec(message)?.[1];
}

interface DashValueOptions {
  argv: string[];
}

/** node's "ambiguous" refusal means the option's value starts with a dash; say so in sarhad's words. */
function dashValueMessageOf(message: string, options: DashValueOptions): string | undefined {
  const option = /^Option '--([\w-]+)' argument is ambiguous/.exec(message)?.[1];
  if (option === undefined) return undefined;
  const index = options.argv.indexOf(`--${option}`);
  if (index === -1 || options.argv[index + 1] === undefined) return undefined;
  const dashWord = options.argv[index + 1];
  if (option === "max-tokens" && /^-\d/.test(dashWord)) return `--max-tokens must be a positive whole number, not "${dashWord}"`;
  return `--${option} needs a value (to give one that starts with a dash, write --${option}=<value>)`;
}

/** Index of the command word: the first argument that is neither an option nor an option's value; -1 if none. */
function commandIndexOf(argv: string[]): number {
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (arg === "--") return index + 1 < argv.length ? index + 1 : -1;
    if (!arg.startsWith("-")) return index;
    if (SPLIT_OPTIONS.includes(arg.slice(2))) index++;
  }
  return -1;
}

function commandWordOf(argv: string[]): string | undefined {
  const index = commandIndexOf(argv);
  return index < 0 ? undefined : argv[index];
}

/** `split <mode>` when the first positional after `split` is a mode, else `split`. */
function splitTopicOf(argv: string[]): HelpTopic {
  const mode = SPLIT_MODES.find((known) => known === commandWordOf(argv));
  return mode === undefined ? "split" : `split ${mode}`;
}

/** The help topic named by argv's command word; undefined for no or an unknown command. */
function helpTopicOf(argv: string[]): HelpTopic | undefined {
  const index = commandIndexOf(argv);
  const word = index < 0 ? undefined : argv[index];
  const topic = ALL_TOPICS.find((known) => known === word && !known.includes(" "));
  if (topic === "split") return splitTopicOf(argv.slice(index + 1));
  return topic;
}

function helpOf(argv: string[]): Parsed {
  const topic = helpTopicOf(argv);
  return { ok: true, cmd: topic === undefined ? { kind: "help" } : { kind: "help", topic } };
}

function usageOf(name: string | undefined): string {
  if (name === "start") return USAGE.start;
  if (name === "check") return USAGE.check;
  if (name === "rebase") return USAGE.rebase;
  if (name === "scopes") return USAGE.scopes;
  if (name === "split") return USAGE.split;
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
  if (name !== "start" && flags.replan) return { ok: false, error: { message: `unknown option "--replan" for ${name}`, usage: usageOf(name) } };
  if (name !== "start" && flags.keepBase) return { ok: false, error: { message: `unknown option "--keep-base" for ${name}`, usage: usageOf(name) } };
  if (name === "split") return splitOf({ ...flags, positionals: rest });
  const splitOption = SPLIT_OPTIONS.find((option) => flags.values[option] !== undefined);
  if (splitOption !== undefined) return { ok: false, error: { message: `unknown option "--${splitOption}" for ${name}`, usage: usageOf(name) } };
  if (name === "rebase") return rebaseOf(flags);
  const isStart = name === "start";
  if (isStart && flags.json) return { ok: false, error: { message: `unknown option "--json" for start`, usage: USAGE.start } };
  if (rest.length > 1) return { ok: false, error: { message: `${name} takes one <repo>; extra argument "${rest[1]}"`, usage: usageOf(name) } };
  const repo = rest[0] ?? ".";
  if (isStart) return { ok: true, cmd: { kind: "start", repo, replan: flags.replan, keepBase: flags.keepBase } };
  return { ok: true, cmd: { kind: name === "scopes" ? "scopes" : "check", repo, json: flags.json } };
}

function rebaseError(message: string): Parsed {
  return { ok: false, error: { message, usage: USAGE.rebase } };
}

/** `rebase <onto> [<repo>]`; positionals here still start with the command word. */
function rebaseOf(flags: Flags): Parsed {
  const [, onto, repo, extra] = flags.positionals;
  if (flags.json) return rebaseError(`unknown option "--json" for rebase`);
  if (onto === undefined) return rebaseError("rebase needs <onto>: the commit the branch was rebased onto");
  if (extra !== undefined) return rebaseError(`rebase takes one <repo>; extra argument "${extra}"`);
  return { ok: true, cmd: { kind: "rebase", onto, repo: repo ?? "." } };
}

function splitError(message: string): Parsed {
  return { ok: false, error: { message, usage: USAGE.split } };
}

const NAME_PART = /^[A-Za-z0-9_][A-Za-z0-9_-]*$/;

/** A chunk prefix is name parts joined by dots, each a valid agent-name part; at most MAX_LEVELS parts. */
function nameErrorOf(prefix: string): string | undefined {
  const parts = prefix.split(".");
  if (!parts.every((part) => NAME_PART.test(part))) {
    return `--name "${prefix}": use letters, digits, _ and -, with . between name parts; no / and no leading, trailing or double .`;
  }
  if (parts.length > MAX_LEVELS) return `--name "${prefix}": nests deeper than ${MAX_LEVELS} levels`;
  return undefined;
}

/** `split <mode> [<repo>]` and its options; positionals here are the ones after `split`. */
function splitOf(flags: Flags): Parsed {
  const [modeWord, repoWord, extra] = flags.positionals;
  const mode = SPLIT_MODES.find((known) => known === modeWord);
  if (modeWord === undefined) return splitError("split needs a mode: review, conflict, implement or callers");
  if (mode === undefined) return splitError(`unknown split mode "${modeWord}" (use review, conflict, implement or callers)`);
  if (extra !== undefined) return splitError(`split takes one <repo>; extra argument "${extra}"`);
  const raw = flags.values["max-tokens"];
  if (typeof raw !== "string") return splitError("split needs --max-tokens <n>");
  if (!/^[1-9]\d*$/.test(raw)) return splitError(`--max-tokens must be a positive whole number, not "${raw}"`);
  if (!Number.isSafeInteger(Number(raw))) return splitError(`--max-tokens must be at most ${Number.MAX_SAFE_INTEGER}`);
  const { base, tiers, out, path, symbol, name, match, fanout } = flags.values;
  const emptyOptions = [
    { name: "base", empty: base === "" },
    { name: "tiers", empty: tiers === "" },
    { name: "out", empty: out === "" },
    { name: "symbol", empty: symbol === "" },
    { name: "path", empty: Array.isArray(path) && path.some((glob) => glob === "") },
    { name: "name", empty: name === "" },
    { name: "match", empty: Array.isArray(match) && match.some((source) => source === "") },
    { name: "fanout", empty: fanout === "" },
  ];
  const emptyOption = emptyOptions.find((option) => option.empty);
  if (emptyOption !== undefined) return splitError(`--${emptyOption.name} needs a value`);
  if (name !== undefined && out === undefined) return splitError("--name is for --out; give --out <dir> too");
  if (mode !== "review" && base !== undefined) return splitError(`--base is for split review, not ${mode}`);
  if (mode !== "review" && tiers !== undefined) return splitError(`--tiers is for split review, not ${mode}`);
  if (mode !== "callers" && symbol !== undefined) return splitError(`--symbol is for split callers, not ${mode}`);
  if (mode === "callers" && typeof symbol !== "string") return splitError("split callers needs --symbol <file>::<name>");
  if (mode !== "implement" && match !== undefined) return splitError(`--match is for split implement, not ${mode}`);
  if (mode !== "implement" && fanout !== undefined) return splitError(`--fanout is for split implement, not ${mode}`);
  if (fanout !== undefined && out === undefined) return splitError("--fanout is for --out; give --out <dir> too");
  const isFanout = typeof fanout === "string" && /^[1-9]\d*$/.test(fanout) && Number(fanout) >= 2 && Number.isSafeInteger(Number(fanout));
  if (fanout !== undefined && !isFanout) return splitError(`--fanout must be a whole number of at least 2, not "${String(fanout)}"`);
  const patterns = Array.isArray(match) ? compileMatch(match.filter((source) => typeof source === "string")) : { ok: true as const, patterns: [] };
  if (!patterns.ok) return splitError(patterns.message);
  const parsed = typeof symbol === "string" ? parseSymbol(symbol) : undefined;
  if (parsed && !parsed.ok) return splitError(parsed.message);
  const text = (value: unknown) => (typeof value === "string" ? value : undefined);
  const paths = Array.isArray(path) ? path.filter((glob) => typeof glob === "string") : [];
  const command: SplitCommand = { mode, repo: repoWord ?? ".", maxTokens: Number(raw), json: flags.json, paths };
  const prefix = text(name);
  if (prefix !== undefined) {
    const nameError = nameErrorOf(prefix);
    if (nameError !== undefined) return splitError(nameError);
  }
  const optional = { base: text(base), tiers: text(tiers), out: text(out), name: prefix };
  for (const [key, value] of Object.entries(optional)) if (value !== undefined) Object.assign(command, { [key]: value });
  if (parsed) command.symbol = parsed.symbol;
  if (fanout !== undefined) command.fanout = Number(fanout);
  if (patterns.patterns.length > 0) command.match = patterns.patterns;
  return { ok: true, cmd: { kind: "split", ...command } };
}

/** `--match` values as regular expressions, multiline so ^ and $ match at line ends; the first that does not compile is refused. */
function compileMatch(sources: string[]): { ok: true; patterns: RegExp[] } | { ok: false; message: string } {
  const patterns: RegExp[] = [];
  for (const source of sources) {
    try {
      patterns.push(new RegExp(source, "m"));
    } catch (error: unknown) {
      const reason = error instanceof Error ? error.message : String(error);
      return { ok: false, message: `--match "${source}" is not a regular expression: ${reason}` };
    }
  }
  return { ok: true, patterns };
}

/** argv = process.argv.slice(2). Help and version win over every other argument. */
export function parseArgs(argv: string[]): Parsed {
  // A bare `sarhad` is a usage error, so a gate that runs it without a command fails rather than passes.
  if (argv.length === 0) return { ok: false, error: { message: "no command given", usage: USAGE.general } };
  if (argv.includes("--help") || argv.includes("-h")) return helpOf(argv);
  if (argv.includes("--version")) return { ok: true, cmd: { kind: "version" } };
  const word = commandWordOf(argv);
  const raw = unsafeNodeParse(argv);
  if (!raw.ok) {
    const message = dashValueMessageOf(raw.message, { argv }) ?? raw.message.split("\n")[0];
    return brokenArgs({ word, unknownOption: unknownOptionOf(raw.message), message });
  }
  return commandOf({ json: raw.parsed.values.json === true, replan: raw.parsed.values.replan === true, keepBase: raw.parsed.values["keep-base"] === true, positionals: raw.parsed.positionals, values: raw.parsed.values });
}
