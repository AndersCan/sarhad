#!/usr/bin/env node
// sarhad start [repo]          record the base, snapshot its API and errors
// sarhad check [repo] [--json] report changes since base; exit 1 on CREEP or new errors
// sarhad scopes [repo] [--json] check scopes against each other; exit 1 on an ERROR
// sarhad split <mode> [repo] --max-tokens <n>  cut a review, conflicts or an implementation into chunks
// sarhad --help | --version
import { claims, grantsSomething, inAnyScope, parseScopes, readScopeFiles, type Scope, scopeFileNames, sharesTopLevel, TOP_LEVEL } from "./scopes.ts";
import { type Command, helpText, parseArgs } from "./args.ts";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, posix, resolve } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { branchOnlyPaths, type BranchOnlyPathsOptions, commitChanges, fileChanges, filesMentioning, git, gitFields, GREP_ALONE, isAncestor, isHeldElsewhere, ownWorkStart, SNAPSHOT_MESSAGE, snapshotCommit, stateDir, upstreamOf } from "./git.ts";
import { type Change, diffChanges, isMember } from "./diff.ts";
import { countRepeats } from "./lines.ts";
import { shellQuote } from "./shell.ts";
import { sameApi } from "./api-order.ts";
import { type Finding, scopeFindings } from "./overlap.ts";
import { nestFindings } from "./grant/grant.ts";
import { agentsOf, containersOf } from "./nest/names.ts";
import { subtotalLines, subtotalsOf } from "./nest/subtotals.ts";
import { copyProjectFiles } from "./plugins/project-files.ts";
import { newDiags, type Plugin, type Snapshot, type ApiEntry, type Diag } from "./plugins/types.ts";
import { tscChannel, typescript } from "./plugins/typescript.ts";
import { config } from "./config.ts";
import { extract } from "./entities.ts";
import { type Declaration, namesOtherSymbol } from "./lsp/resolve.ts";
import { openSession, type Session } from "./lsp/session.ts";
import { QUERY_REVISION } from "./lang.ts";
import { split } from "./split/command.ts";
import { styleText } from "node:util";
import { colourLine, type Paint } from "./colour/colour.ts";
import { absorbedCreep, creepClaims, type CreepRow, unreportedOf } from "./stack/kept-base.ts";
import { addedLine, addLayer, type LayerOutcome, refusalLine } from "./stack/layer.ts";
import { replanLines, replanOf } from "./stack/replan.ts";
import { apiDelta } from "./report/api-delta.ts";
import { implementsType } from "./hints/implementers.ts";
import { onlyOptionalAdded } from "./hints/optional-members.ts";
import { planHintLine, planHints } from "./grant/plan-hint.ts";

const PLUGINS: Plugin[] = [typescript];

/** A base's cache, keyed on the query revision too: a snapshot taken with other queries holds other entities. */
function baseCacheDir(state: string, commit: string): string {
  return join(state, "cache", `${commit}-${QUERY_REVISION}`);
}

/**
 * A plugin's cached base snapshot, its paths repo-root relative whatever folder start ran in (sarhad#66).
 * The name changed with that format, so a cache written before it is ignored and rebuilt from git.
 */
function cacheFile(cacheDir: string, plugin: Plugin): string {
  return join(cacheDir, `${plugin.id}.root-paths.json`);
}

const PROJECT_VERSION = 1;
/** Written by start next to the plugin snapshots: the folder the plugins ran in, as `git rev-parse --show-prefix` prints it. */
interface ProjectFile {
  version: number;
  prefix: string;
}

/**
 * The folder the base's plugins ran in. `prefix` is undefined for a base written before project.json existed; a version
 * this sarhad does not know is refused, not guessed at.
 */
type RecordedProject = { ok: true; prefix: string | undefined } | { ok: false; reason: string };

/** The text of a base's project.json, or undefined when the base has none. */
function unsafeReadProject(cacheDir: string): string | undefined {
  return existsSync(join(cacheDir, "project.json")) ? readFileSync(join(cacheDir, "project.json"), "utf8") : undefined;
}

function parseProject(text: string | undefined): RecordedProject {
  if (text === undefined) return { ok: true, prefix: undefined };
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, reason: "has an unreadable project.json" };
  }
  const recordedVersion = typeof parsed === "object" && parsed !== null && "version" in parsed ? parsed.version : undefined;
  const recordedPrefix = typeof parsed === "object" && parsed !== null && "prefix" in parsed ? parsed.prefix : undefined;
  if (!Number.isInteger(recordedVersion)) return { ok: false, reason: "has an unreadable project.json" };
  if (recordedVersion !== PROJECT_VERSION) return { ok: false, reason: "was recorded by a newer sarhad" };
  if (recordedPrefix !== undefined && typeof recordedPrefix !== "string") return { ok: false, reason: "has an unreadable project.json" };
  return { ok: true, prefix: recordedPrefix };
}

interface PluginPrefixOptions {
  prefix: string; // the folder given, as `git rev-parse --show-prefix` prints it
}

/**
 * The folder the plugins run in: the folder given, or else the nearest folder above it, up to the root, that a plugin
 * applies to. A folder with no project config of its own (docs/) is still type-checked by the project around it.
 */
function pluginPrefix(root: string, options: PluginPrefixOptions): string {
  let prefix = options.prefix;
  for (;;) {
    const folder = join(root, prefix);
    if (PLUGINS.some((plugin) => plugin.applies(folder))) return prefix;
    if (prefix === "") return options.prefix;
    const parent = posix.dirname(prefix);
    prefix = parent === "." ? "" : `${parent}/`;
  }
}

/** A snapshot with its paths made repo-root relative: plugins report them relative to the folder they ran in. */
interface RootRelativeOptions {
  prefix: string; // the folder the plugin ran in, as `git rev-parse --show-prefix` prints it
}

function rootRelative(snapshot: Snapshot, options: RootRelativeOptions): Snapshot {
  const { prefix } = options;
  if (prefix === "") return snapshot;
  const api: ApiEntry[] = [];
  // Joined then normalized: a plugin file outside the subdirectory is "../" relative (pkg/app/../../common/x.ts).
  for (const entry of snapshot.api) api.push({ ...entry, file: posix.normalize(prefix + entry.file) });
  const diags: Diag[] = [];
  for (const diag of snapshot.diags) diags.push({ ...diag, file: posix.normalize(prefix + diag.file) });
  const entries = snapshot.entries?.map((entry) => ({
    ...entry,
    file: posix.normalize(prefix + entry.file),
    names: entry.names.map((name) => ({ ...name, file: name.file === undefined ? undefined : posix.normalize(prefix + name.file) })),
  }));
  return { ...snapshot, api, diags, entries };
}

async function snapshotAll(dir: string, plugins: Plugin[]) {
  const work = mkdtempSync(join(tmpdir(), "sarhad-"));
  try {
    return await Promise.all(plugins.map((p) => { const w = join(work, p.id); mkdirSync(w); return p.snapshot(dir, w); }));
  } finally { rmSync(work, { recursive: true, force: true }); }
}

/** Refuses before any other git call: the path, the repo, the commits. Returns the absolute path. */
function preflight(input: string): string {
  const abs = resolve(input);
  if (!existsSync(abs) || !statSync(abs).isDirectory()) throw new Error(`no such directory: ${input}`);
  const gitOk = (args: string[]) => spawnSync("git", ["-C", abs, ...args], { encoding: "utf8" }).status === 0;
  const inside = spawnSync("git", ["-C", abs, "rev-parse", "--is-inside-work-tree"], { encoding: "utf8" });
  if (inside.error) throw new Error(`git: ${inside.error.message}`);
  if (inside.status !== 0) {
    // Only git's "not a repository" message names the folder, on whichever line it comes; any other git failure shows git's own fatal line, past any warning before it.
    if (/^fatal: not a git repository \(or any /m.test(inside.stderr)) throw new Error(`${abs} is not inside a git repository`);
    const firstLine = inside.stderr.split("\n").find((line) => line.startsWith("fatal: ")) ?? inside.stderr.split("\n")[0];
    const detail = firstLine || (inside.signal ? `killed by ${inside.signal}` : `exit ${inside.status}`);
    throw new Error(`git: ${detail}`);
  }
  // Inside a bare repository or a .git folder git exits 0 and prints "false".
  if (inside.stdout.trim() !== "true") throw new Error(`${abs} is a bare repository or a .git folder, not a work tree: give the folder that holds the checked-out files`);
  if (!gitOk(["rev-parse", "--verify", "-q", "HEAD"])) throw new Error(`${abs} has no commits; make the first commit, then run sarhad start`);
  return abs;
}

type FindingsOutcome = { ok: true; findings: Finding[] } | { ok: false; message: string };

/** The scope files, always from `.scopes/` at the repo root: their globs name repo-root paths, whatever folder sarhad is given. */
function rootScopeFiles(repo: string): Record<string, string> {
  return readScopeFiles(git(repo, ["rev-parse", "--show-toplevel"]));
}

function findingsOf(repo: string): FindingsOutcome {
  const scopeFiles = rootScopeFiles(repo);
  const parsed = parseScopes(scopeFiles);
  if (!parsed.ok) return parsed;
  // Globs match repo-root paths, so list from the root (`:/`) even when repo is a subdirectory.
  const files = git(repo, ["ls-files", "--full-name", "-z", "--", ":/"]).split("\0").filter(Boolean);
  const nest = nestFindings({ agents: agentsOf(scopeFiles), scopes: parsed.scopes });
  return { ok: true, findings: [...nest, ...scopeFindings({ scopes: parsed.scopes, files })] };
}

/** Ignores the format: plain text. */
const plain: Paint = (_format, text) => text;

/** Plain text when NO_COLOR is set and not empty (no-color.org), even if FORCE_COLOR is also set; node's styleText lets FORCE_COLOR win. */
const paint: Paint = config.noColor ? plain : styleText;

/** Prints one report line, coloured when stdout is a terminal; a pipe, NO_COLOR or an agent's shell gets plain text. */
function say(line: string): void {
  console.log(colourLine(line, { paint }));
}

interface CountedOptions {
  noun: string;
}

/** `1 error`, `2 errors`: the noun gets an s unless the count is exactly one. */
function counted(count: number, options: CountedOptions): string {
  const suffix = count === 1 ? "" : "s";
  return `${count} ${options.noun}${suffix}`;
}

function printFindings(findings: Finding[]): void {
  for (const finding of findings) {
    const where = finding.file ?? finding.glob;
    say(where === undefined ? `${finding.level} ${finding.message}` : `${finding.level} ${where}: ${finding.message}`);
  }
}

function scopesCommand(cmd: Extract<Command, { kind: "scopes" }>): number {
  const repo = preflight(cmd.repo);
  const outcome = findingsOf(repo);
  if (!outcome.ok) {
    console.error(`sarhad: ${outcome.message}`);
    return 2;
  }
  const findings = outcome.findings;
  const errors = findings.filter((finding) => finding.level === "ERROR").length;
  const exit = errors ? 1 : 0;
  if (cmd.json) {
    console.log(JSON.stringify({ findings, exit }, undefined, 2));
    return exit;
  }
  printFindings(findings);
  const warnings = findings.length - errors;
  say(findings.length ? `result: ${errors} ERROR, ${warnings} WARN` : "result: clean");
  return exit;
}

/**
 * Scopes are recorded once per base, so re-running start after an edit to .scopes/ cannot widen an agent's claim.
 * An empty record is the one exception: scopes written after a first start are the plan, not a widening.
 */
interface ScopeRecord {
  repo: string;
  scopesFile: string;
}

interface LayerRecordOptions {
  repo: string;
  base: string;
  scopesFile: string;
  changed: string[];
  /** The structural changes since the base, so a layer cannot leave one unclaimed. */
  pending: Change[];
}

/** The decided layer step: "added" carries the write that records it, so a caller can defer the write past later steps. */
type LayerStep = { step: "refused" } | { step: "unchanged" } | { step: "added" | "renamed"; write: () => void };

/** The decided `start --replan` step; "replaced" carries the write and the report lines, printed once the snapshots exist. */
type ReplanStep = { step: "added" | "renamed"; write: () => void } | { step: "same" } | { step: "replaced"; write: () => void; lines: string[] };

interface ReplanStepOptions {
  repo: string;
  base: string;
  scopesFile: string;
  changed: string[];
  pending: Change[];
}

function isNever(value: never): never {
  throw new Error(`unexpected value: ${String(value)}`);
}

/**
 * A base's recorded scope files and replan count. No record, or one that is not JSON, reads as no plan and no count;
 * a count that is not a non-negative integer reads as 1.
 */
function readRecord(scopesFile: string): { files: Record<string, string>; replans: number } {
  if (!existsSync(scopesFile)) return { files: {}, replans: 0 };
  let record: { files?: Record<string, string>; replans?: unknown } | undefined;
  try {
    record = JSON.parse(readFileSync(scopesFile, "utf8")) ?? undefined;
  } catch {
    return { files: {}, replans: 0 };
  }
  const files = record?.files ?? {};
  const replans = record?.replans;
  if (replans === undefined) return { files, replans: 0 };
  const isCount = typeof replans === "number" && Number.isInteger(replans) && replans >= 0;
  return { files, replans: isCount ? replans : 1 };
}

/** The scope files a base's scopes.json records; undefined when it is not what `start` writes. */
function recordedScopeFiles(scopesFile: string): Record<string, string> | undefined {
  let record: unknown;
  try {
    record = JSON.parse(readFileSync(scopesFile, "utf8"));
  } catch {
    return undefined;
  }
  const listed: unknown = record instanceof Object && "files" in record ? record.files : undefined;
  if (!(listed instanceof Object) || Array.isArray(listed)) return undefined;
  const files: Record<string, string> = {};
  for (const [name, text] of Object.entries(listed)) {
    if (typeof text !== "string") return undefined;
    files[name] = text;
  }
  return files;
}

interface UnreadableScopesOptions {
  /** The base's short sha. */
  base: string;
}

function unreadableScopes(root: string, options: UnreadableScopesOptions): string {
  return `sarhad: base ${options.base} has an unreadable scopes.json; commit or discard any uncommitted edits, then run 'sarhad start ${root}' again`;
}

interface WriteRecordOptions {
  files: Record<string, string>;
  replans: number;
}

/** Written to a temporary file and renamed, so an interrupted start never leaves a truncated record. */
function writeRecord(scopesFile: string, options: WriteRecordOptions): void {
  const temporary = `${scopesFile}.${process.pid}.tmp`;
  writeFileSync(temporary, JSON.stringify({ version: 1, files: options.files, replans: options.replans }));
  renameSync(temporary, scopesFile);
}

/** The scope files as they are now; unreadable ones count as none, so every recorded agent is refused or replaced. */
function currentScopeFiles(repo: string): Record<string, string> {
  try {
    return rootScopeFiles(repo);
  } catch {
    return {};
  }
}

/** The scope files in `.scopes/` now, with those that do not read apart. */
interface ScopesNow {
  texts: Record<string, string>;
  /** What `start --replan` refuses in them, one line each: a file that cannot be read, then the first thing that does not parse, such as two files for one agent. */
  refused: string[];
}

/** Undefined when there is no `.scopes/` at all: a deleted folder is no edit of the plan (#396). */
function scopesNow(repo: string): ScopesNow | undefined {
  const dir = join(git(repo, ["rev-parse", "--show-toplevel"]), ".scopes");
  if (!existsSync(dir)) return undefined;
  const texts: Record<string, string> = {};
  const refused: string[] = [];
  for (const name of scopeFileNames(dir)) {
    try {
      texts[name] = readFileSync(join(dir, name), "utf8");
    } catch {
      refused.push(`.scopes/${name} cannot be read; fix or delete it`);
    }
  }
  const parsed = parseScopes(texts);
  if (!parsed.ok) refused.push(parsed.message.split("\n")[0]);
  return { texts, refused };
}

interface StaleScopeOptions {
  now: ScopesNow | undefined;
  recorded: Record<string, string>;
  /** The base is kept past HEAD, so the hint names `--keep-base --replan`. */
  keepBase: boolean;
}

/**
 * What a replan would refuse, then one warning per root scope file that is new, gone or differs from its recorded text: check still judges by the recorded scopes.
 * A rename alone with the same agent texts is no change, so it gives none. A file named as refused gets no second warning.
 */
function staleScopeWarnings(repo: string, options: StaleScopeOptions): string[] {
  const { now, recorded, keepBase } = options;
  if (now === undefined || sameAgentTexts(now.texts, recorded)) return now?.refused ?? [];
  const recordedKeys = new Set(agentTextKeys(recorded));
  const texts = Object.entries(now.texts);
  const agents = texts.map(([name]) => agentName(name));
  const duplicated = new Set(agents.filter((agent, index) => agents.indexOf(agent) !== index));
  const stale: string[] = [];
  for (const [name, text] of texts) {
    if (!duplicated.has(agentName(name)) && !recordedKeys.has(JSON.stringify([agentName(name), text]))) stale.push(name);
  }
  for (const name of Object.keys(recorded)) {
    const isRefused = now.refused.some((line) => line.startsWith(`.scopes/${name} `));
    if (!agents.includes(agentName(name)) && !isRefused) stale.push(name);
  }
  const command = keepBase ? "sarhad start --keep-base --replan" : "sarhad start --replan";
  let hint = `run '${command} ${repo}' to use it`;
  // The command refuses such files, and an empty plan, so the step before it is named too.
  if (now.refused.length > 0) hint = `fix the scope files above, then ${hint}`;
  else if (texts.length === 0) hint = `write the new plan's scope files, then ${hint}`;
  return [...now.refused, ...stale.map((name) => `.scopes/${name} changed since start; check still uses the recorded scopes: ${hint}`)];
}

function sameFiles(left: Record<string, string>, right: Record<string, string>): boolean {
  const leftNames = Object.keys(left).sort();
  const rightNames = Object.keys(right).sort();
  return leftNames.length === rightNames.length && leftNames.every((name, index) => name === rightNames[index] && left[name] === right[name]);
}

/** Whether two scope file sets hold the same texts under the same agents, file extensions aside (a rename only). */
function sameAgentTexts(files: Record<string, string>, other: Record<string, string>): boolean {
  const left = agentTextKeys(files);
  const right = agentTextKeys(other);
  return left.length === right.length && left.every((key, index) => key === right[index]);
}

/** Sorted keys of a scope file set: each file's agent name (extension dropped) and text. */
function agentTextKeys(files: Record<string, string>): string[] {
  const keys: string[] = [];
  for (const [name, text] of Object.entries(files)) keys.push(JSON.stringify([agentName(name), text]));
  return keys.sort();
}

/** A scope file's agent name: its file name without the extension. */
function agentName(file: string): string {
  return file.replace(/\.ya?ml$/, "");
}

function unchangedLine(shortBase: string): string {
  return `scopes unchanged since recorded on base ${shortBase}; nothing replaced`;
}

interface GuardedLayerOptions {
  current: Record<string, string>;
  changed: string[];
  pending: Change[];
}

/**
 * addLayer, then one more refusal: an agent that would claim a change the record leaves CREEP (creepClaims), since a
 * layer must not turn CREEP into claimed work. Refusals are sorted by agent, one per agent, addLayer's reason first.
 */
function guardedLayer(recorded: Record<string, string>, options: GuardedLayerOptions): LayerOutcome {
  const outcome = addLayer(recorded, options);
  const claimed = creepClaims(options.pending, { recorded, current: options.current });
  const refused = outcome.ok ? [] : outcome.refused;
  const named = new Set(refused.map((entry) => entry.agent));
  const extra = claimed.filter((entry) => !named.has(entry.agent));
  if (refused.length === 0 && extra.length === 0) return outcome;
  const all = [...refused, ...extra];
  all.sort((left, right) => left.agent < right.agent ? -1 : left.agent > right.agent ? 1 : 0);
  return { ok: false, refused: all };
}

/**
 * Adds the current scope files to a base's record as layers (guardedLayer), or refuses them and names why.
 * "unchanged" means nothing was added, so the caller decides what follows.
 */
function addScopeLayers(options: LayerRecordOptions): LayerStep {
  const { repo, base, scopesFile, changed, pending } = options;
  const recorded = readRecord(scopesFile);
  if (Object.keys(recorded.files).length === 0) return { step: "unchanged" };
  let current: Record<string, string> = {};
  try {
    current = rootScopeFiles(repo);
  } catch {
    // Unreadable scope files count as removed, so every recorded agent is refused.
  }
  // A rename alone is no layer: the same agents and texts under new file names (addLayer would refuse them as removed).
  if (!sameFiles(recorded.files, current) && sameAgentTexts(recorded.files, current)) return renamedStep({ base, scopesFile, recorded, current });
  const outcome = guardedLayer(recorded.files, { current, changed, pending });
  const shortBase = base.slice(0, 12);
  if (!outcome.ok) {
    console.error(refusalLine(outcome.refused, { base: shortBase, repo }));
    return { step: "refused" };
  }
  if (outcome.added.length === 0) return { step: "unchanged" };
  const { files, added } = outcome;
  function write(): void {
    writeRecord(scopesFile, { files, replans: recorded.replans });
    console.log(addedLine(added, { base: shortBase }));
  }
  return { step: "added", write };
}

interface RenamedStepOptions {
  base: string;
  scopesFile: string;
  recorded: { files: Record<string, string>; replans: number };
  current: Record<string, string>;
}

/** Scope files renamed with the same agents and texts: the record takes the current names and says what moved. Not a replan. */
function renamedStep(options: RenamedStepOptions): { step: "renamed"; write: () => void } {
  const { base, scopesFile, recorded, current } = options;
  const pairs: string[] = [];
  for (const oldName of Object.keys(recorded.files).sort()) {
    const agent = oldName.replace(/\.ya?ml$/, "");
    const newName = Object.keys(current).find((name) => name.replace(/\.ya?ml$/, "") === agent);
    if (newName !== undefined && newName !== oldName) pairs.push(`${oldName} -> ${newName}`);
  }
  const shortBase = base.slice(0, 12);
  const renamedList = pairs.join(", ");
  const line = `scope files renamed on base ${shortBase}: ${renamedList}; nothing replaced`;
  return { step: "renamed", write: () => { writeRecord(scopesFile, { files: current, replans: recorded.replans }); console.log(line); } };
}

/**
 * The decided `start --replan` step for a base: scope files that are new layers are added, the same ones change nothing,
 * and anything else replaces the record and counts as one more replan. A refused layer is replaced, not refused.
 */
function replanStep(options: ReplanStepOptions): ReplanStep {
  const { repo, base, scopesFile, changed, pending } = options;
  const recorded = readRecord(scopesFile);
  const current = currentScopeFiles(repo);
  if (Object.keys(recorded.files).length > 0) {
    // A layer that would claim CREEP is no plain layer here either: it replaces the plan, counted and reported.
    const outcome = guardedLayer(recorded.files, { current, changed, pending });
    if (outcome.ok && outcome.added.length > 0) {
      const { files, added } = outcome;
      const shortBase = base.slice(0, 12);
      return {
        step: "added",
        write: () => {
          writeRecord(scopesFile, { files, replans: recorded.replans });
          console.log(addedLine(added, { base: shortBase }));
        },
      };
    }
    if (sameFiles(recorded.files, current)) return { step: "same" };
    if (sameAgentTexts(recorded.files, current)) return renamedStep({ base, scopesFile, recorded, current });
  }
  const count = recorded.replans + 1;
  const lines = replanLines(replanOf(recorded.files, { current, pending }), { base: base.slice(0, 12), count });
  return { step: "replaced", lines, write: () => writeRecord(scopesFile, { files: current, replans: count }) };
}

interface ApplyReplanOptions {
  shortBase: string;
}

/** Prints and writes the decided replan step; a replaced record prints its lines once written. */
function applyReplan(step: ReplanStep, options: ApplyReplanOptions): void {
  switch (step.step) {
    case "added":
    case "renamed": step.write(); break;
    case "same": console.log(unchangedLine(options.shortBase)); break;
    case "replaced":
      step.write();
      for (const line of step.lines) console.log(line);
      break;
    default: isNever(step);
  }
}

/** Records the scope files of a base that has no record yet; a record that exists is kept, its layers were added by addScopeLayers. */
function recordScopes(options: ScopeRecord): void {
  const { repo, scopesFile } = options;
  let current: Record<string, string> = {};
  try {
    current = rootScopeFiles(repo);
  } catch {
    // start refused scope files that do not read before this; one that stopped reading since is an empty record, replaced by a later start.
  }
  // A record that parses as JSON is kept even when its scopes do not parse: a start after widening a malformed scope file must stay fail-closed.
  const existing = readRecord(scopesFile);
  if (Object.keys(existing.files).length > 0) return;
  writeRecord(scopesFile, { files: current, replans: existing.replans });
}

/** The scopes as written; `unreadable` when scope files exist but do not read or parse. */
function scopesAsWritten(repo: string): { scopes: Scope[] } | { unreadable: string } {
  try {
    const parsed = parseScopes(rootScopeFiles(repo));
    return parsed.ok ? { scopes: parsed.scopes } : { unreadable: parsed.message };
  } catch (error: unknown) {
    return { unreadable: error instanceof Error ? error.message : String(error) };
  }
}

interface StashedFilesOptions {
  base: string;
}

/**
 * Files that the stash entries on HEAD change against `base`, sorted and de-duplicated. Only entries whose first parent is HEAD
 * count, as `git stash` makes them; untracked files sit in a third parent. Scope files are left out. Undefined when no entry
 * has HEAD as first parent: the edits were discarded, so the base is no stash.
 */
function stashedFiles(repo: string, options: StashedFilesOptions): string[] | undefined {
  const { base } = options;
  const head = git(repo, ["rev-parse", "HEAD"]);
  const listed = git(repo, ["stash", "list", "--format=%H %P"]);
  const lines = listed.split("\n").filter((line) => line !== "");
  const entries = lines.map((line) => line.split(" "));
  const own = entries.filter(([, ...parents]) => parents[0] === head);
  if (own.length === 0) return undefined;
  const files = new Set<string>();
  for (const [sha, ...parents] of own) {
    const changed = gitFields(repo, { args: ["diff", "--name-only", "--no-renames", "--no-relative", "-z", base, sha], input: "" });
    if (parents.length > 2) changed.push(...gitFields(repo, { args: ["ls-tree", "-r", "--name-only", "-z", "--full-tree", `${sha}^3`], input: "" }));
    for (const file of changed) if (file !== "" && !file.startsWith(".scopes/")) files.add(file);
  }
  return [...files].sort();
}

interface StashedOptions {
  repo: string;
  base: string;
  scopesFile: string;
  replan: boolean;
  changed: string[];
}

/** Scope files against a stashed snapshot base: as for pending edits, but none are in the tree. The base is kept, never rewritten. */
function stashedScopes(options: StashedOptions): number {
  const { repo, base, scopesFile, replan, changed } = options;
  const shortBase = base.slice(0, 12);
  if (replan) {
    applyReplan(replanStep({ repo, base, scopesFile, changed, pending: [] }), { shortBase });
    return 0;
  }
  const layered = addScopeLayers({ repo, base, scopesFile, changed, pending: [] });
  switch (layered.step) {
    case "refused": return 2;
    case "added":
    case "renamed":
      layered.write();
      return 0;
    case "unchanged":
      console.log(`scopes unchanged since recorded on base ${shortBase}; base kept, though the working tree no longer holds its uncommitted edits`);
      return 0;
    default: return isNever(layered);
  }
}

interface KeepBaseOptions {
  repo: string;
  previous: string;
  /** The HEAD the recorded base was taken on: the base itself, or the parent of a snapshot base. */
  previousHead: string;
  state: string;
  replan: boolean;
}

/**
 * `start --keep-base`: the recorded base stays although HEAD may have moved past it. The scope files are layered on
 * it (or, with --replan, replace its plan) against every change since it, committed or not; no snapshot is retaken.
 */
async function keepRecordedBase(options: KeepBaseOptions): Promise<number> {
  const { repo, previous, previousHead, state, replan } = options;
  const shortBase = previous.slice(0, 12);
  const recordNew = `run 'sarhad start ${repo}' to record a new base`;
  if (!isAncestor(repo, { older: previousHead, newer: "HEAD" })) {
    console.error(`sarhad: recorded base ${shortBase} is not an ancestor of HEAD, so --keep-base cannot keep it; ${recordNew}`);
    return 2;
  }
  const cacheDir = baseCacheDir(state, previous);
  const scopesFile = join(cacheDir, "scopes.json");
  // check refuses a base without these, so keeping one would leave a base nothing can check against.
  if (!existsSync(scopesFile) || !parseProject(unsafeReadProject(cacheDir)).ok) {
    console.error(`sarhad: base ${shortBase} has no usable record, so --keep-base cannot keep it; ${recordNew}`);
    return 2;
  }
  const changes = fileChanges(repo, previous);
  const changed = [...new Set(changes.flatMap((change) => change.oldFile === undefined ? [change.file] : [change.file, change.oldFile]))].sort();
  const pending = (await diffChanges(changes)).filter((change) => change.type !== "cosmetic");
  if (replan) {
    applyReplan(replanStep({ repo, base: previous, scopesFile, changed, pending }), { shortBase });
  } else {
    // An empty record is layered like any other: addScopeLayers' "scopes written after a first start" rule is for a new base.
    const recorded = readRecord(scopesFile);
    const current = currentScopeFiles(repo);
    // A rename alone is no layer (as in addScopeLayers): the record takes the new names, not a refusal.
    if (!sameFiles(recorded.files, current) && sameAgentTexts(recorded.files, current)) {
      renamedStep({ base: previous, scopesFile, recorded, current }).write();
    } else {
      const outcome = guardedLayer(recorded.files, { current, changed, pending });
      if (!outcome.ok) {
        console.error(refusalLine(outcome.refused, { base: shortBase, repo, flags: "--keep-base " }));
        return 2;
      }
      if (outcome.added.length === 0) console.log(`scopes unchanged since recorded on base ${shortBase}; nothing added`);
      else {
        writeRecord(scopesFile, { files: outcome.files, replans: recorded.replans });
        console.log(addedLine(outcome.added, { base: shortBase }));
      }
    }
  }
  const ahead = Number(git(repo, ["rev-list", "--count", `${previousHead}..HEAD`]));
  const past = ahead === 0 ? "" : ` (HEAD is ${counted(ahead, { noun: "commit" })} past it)`;
  console.log(`base ${shortBase} kept for ${repo}${past}; run 'sarhad check ${repo}' after the agents' edits`);
  return 0;
}

interface ReplacedBase {
  base: string;
  scopesFile: string;
  /** Whether HEAD is past the base, so --keep-base can keep it; a rewritten base cannot be kept. */
  keepable: boolean;
}

interface UnreportedLineOptions {
  repo: string;
  replaced: ReplacedBase;
}

/**
 * The WARN for a base HEAD moved past, about to be replaced: what check would still count against it, from the diff and
 * its recorded scopes only (no compiler plugin). Undefined when none of it is CREEP.
 */
async function unreportedLine(options: UnreportedLineOptions): Promise<string | undefined> {
  const { repo, replaced } = options;
  // check refuses a base without a usable record, so there is nothing it could have judged against to warn about.
  const cacheDir = dirname(replaced.scopesFile);
  if (!existsSync(replaced.scopesFile) || !parseProject(unsafeReadProject(cacheDir)).ok) return undefined;
  const changes = await diffChanges(fileChanges(repo, replaced.base));
  const unreported = unreportedOf(changes, { recorded: readRecord(replaced.scopesFile).files });
  if (unreported.changes === 0 || unreported.creep === 0) return undefined;
  const creep = unreported.creep === undefined ? "CREEP unknown (its scopes do not read)" : `${unreported.creep} of them CREEP`;
  const since = counted(unreported.changes, { noun: "change" });
  const shortBase = replaced.base.slice(0, 12);
  const hint = replaced.keepable ? `; 'sarhad start --keep-base ${repo}' keeps the recorded base instead` : "";
  return `WARN base ${shortBase} replaced: check no longer reports the ${since} since it, ${creep}${hint}`;
}

interface StartOptions {
  replan: boolean;
  keepBase: boolean;
}

async function start(input: string, options: StartOptions): Promise<number> {
  const { replan, keepBase } = options;
  const repo = preflight(input);
  /**
   * A planning bug is cheapest to fix now: start prints the findings and still records the base. Scope files that do not
   * read are refused instead (sarhad#188): a base recorded without scopes leaves no check for the edits made after it.
   */
  let outcome: FindingsOutcome;
  try {
    outcome = findingsOf(repo);
  } catch (error: unknown) {
    outcome = { ok: false, message: error instanceof Error ? error.message : String(error) };
  }
  if (!outcome.ok) {
    console.error(`sarhad: scopes do not read: ${outcome.message}; fix .scopes, then run 'sarhad start ${repo}' again`);
    return 2;
  }
  if (replan && Object.keys(currentScopeFiles(repo)).length === 0) {
    console.error(`sarhad: --replan needs scope files in .scopes/; nothing replaced`);
    return 2;
  }
  if (keepBase && !existsSync(join(stateDir(repo), "base"))) {
    console.error(`sarhad: --keep-base needs a recorded base; run 'sarhad start ${repo}' first`);
    return 2;
  }
  printFindings(outcome.findings);
  const state = stateDir(repo);
  const base = snapshotCommit(repo);
  // A base taken with edits pending is a snapshot on top of its HEAD; refuse to re-baseline over them while HEAD has not moved.
  const baseFile = join(state, "base");
  /** A recorded base HEAD has moved past, which this start replaces: check's report against it is lost, so it is warned about. */
  let replaced: ReplacedBase | undefined;
  if (existsSync(baseFile)) {
    const previous = readFileSync(baseFile, "utf8").trim();
    const previousShort = previous.slice(0, 12);
    let previousHead: string;
    try {
      previousHead = git(repo, ["log", "-1", "--format=%s", previous]) === SNAPSHOT_MESSAGE ? git(repo, ["rev-parse", `${previous}^`]) : previous;
    } catch {
      if (keepBase) {
        console.error(`sarhad: recorded base ${previousShort} cannot be read, so --keep-base cannot keep it; run 'sarhad start ${repo}' to record a new base`);
        return 2;
      }
      // Pruned or missing: HEAD cannot be compared, so refuse only while edits are pending; a clean tree hides none.
      if (base !== git(repo, ["rev-parse", "HEAD"])) {
        console.error(`sarhad: recorded base ${previousShort} cannot be read; commit or discard the changes, then delete ${baseFile} and run 'sarhad start ${repo}' again`);
        return 2;
      }
      previousHead = "";
    }
    const head = git(repo, ["rev-parse", "HEAD"]);
    const headUnmoved = previousHead === head;
    // Same tree as the record means no edits since it: a snapshot re-taken under another identity is not an edit.
    const editsPending = base !== head && git(repo, ["rev-parse", `${base}^{tree}`]) !== git(repo, ["rev-parse", `${previous}^{tree}`]);
    const previousScopesFile = join(baseCacheDir(state, previous), "scopes.json");
    // A stashed snapshot base keeps its plan: its scopes are layered or replanned on it, and it is never re-baselined.
    const stashed = headUnmoved && base === head && previous !== head && Object.keys(readRecord(previousScopesFile).files).length > 0 ? stashedFiles(repo, { base: previous }) : undefined;
    if (stashed !== undefined) return stashedScopes({ repo, base: previous, scopesFile: previousScopesFile, replan, changed: stashed });
    if (keepBase) return keepRecordedBase({ repo, previous, previousHead, state, replan });
    const movedPast = !headUnmoved && previousHead !== "" && isAncestor(repo, { older: previousHead, newer: "HEAD" });
    // A base HEAD no longer holds (amended or rebased away) is replaced too: its CREEP changes are named by the WARN.
    if (!headUnmoved && previousHead !== "") replaced = { base: previous, scopesFile: previousScopesFile, keepable: movedPast };
    // A replan would record the pending edits in a new base without a check: refuse before anything is written.
    const replanOverPending = !headUnmoved && previousHead !== "" && replan && base !== head;
    if (replanOverPending) {
      // --keep-base only works while the recorded base is an ancestor of HEAD; after an amend it is not, so only the commit-or-stash advice applies.
      const keepBaseAdvice = movedPast ? ` run 'sarhad start --keep-base --replan ${repo}' to replan on the recorded base, or` : "";
      const moved = movedPast ? "moved past" : "moved off";
      console.error(`sarhad: HEAD ${moved} base ${previousShort} and edits are pending, so --replan would record them in a new base unchecked;${keepBaseAdvice} commit or stash the edits first; nothing changed`);
      return 2;
    }
    if (headUnmoved && editsPending) {
      const changes = fileChanges(repo, previous);
      const changedFiles = [...new Set(changes.flatMap((change) => change.oldFile === undefined ? [change.file] : [change.file, change.oldFile]))].sort();
      // Edits pending on the recorded base may add scope layers to its record; they never need a clean tree.
      const pending = (await diffChanges(changes)).filter((change) => change.type !== "cosmetic");
      if (replan) {
        applyReplan(replanStep({ repo, base: previous, scopesFile: previousScopesFile, changed: changedFiles, pending }), { shortBase: previousShort });
        return 0;
      }
      const layered = addScopeLayers({ repo, base: previous, scopesFile: previousScopesFile, changed: changedFiles, pending });
      switch (layered.step) {
        case "refused": return 2;
        case "added":
          layered.write();
          return 0;
        // A rename adds no scope, so the pending edits are refused as they are without it.
        case "renamed":
        case "unchanged": break;
        default: return isNever(layered);
      }
      console.error(`working tree changed since base ${previousShort}; run 'sarhad check ${repo}', then commit or discard the changes before 'sarhad start' again`);
      const changedList = changedFiles.join(", ");
      const discard = discardCommand(repo, { base: previous, files: changedFiles });
      console.error(`changed: ${changedList}`);
      console.error(`discard with: ${discard}`);
      return 2;
    }
  }
  // Pending edits outside every scope would be folded into the base unchecked: refuse, so they are committed or scoped first.
  const tip = git(repo, ["rev-parse", "HEAD"]);
  const hasPendingEdits = base !== tip;
  const written = hasPendingEdits ? scopesAsWritten(repo) : { scopes: [] };
  if ("unreadable" in written) {
    console.error(`uncommitted edits cannot be checked: the scopes do not read (${written.unreadable}); fix them, or commit or discard the edits, then run 'sarhad start ${repo}' again`);
    return 2;
  }
  const scopes = written.scopes;
  if (scopes.length > 0) {
    const outside = new Set<string>();
    const granting = scopes.filter(grantsSomething);
    for (const change of fileChanges(repo, "HEAD")) {
      for (const file of [change.file, change.oldFile]) {
        if (file !== undefined && !inAnyScope(file, granting)) outside.add(file);
      }
    }
    if (outside.size > 0) {
      const sorted = [...outside].sort();
      const listed = sorted.join(", ");
      console.error(`uncommitted edits outside every scope: ${listed}; commit or discard them, or add them to a scope, then run 'sarhad start ${repo}' again`);
      return 2;
    }
  }
  // A base already recorded (same sha, or an earlier start of it) takes new scope files as layers; a refusal writes nothing.
  /** The layers are written only once the snapshots exist, so a failed start keeps the record it had. */
  const recordFile = join(baseCacheDir(state, base), "scopes.json");
  const replanned = replan && Object.keys(readRecord(recordFile).files).length > 0 ? replanStep({ repo, base, scopesFile: recordFile, changed: [], pending: [] }) : undefined;
  const layers: LayerStep = replanned === undefined ? addScopeLayers({ repo, base, scopesFile: recordFile, changed: [], pending: [] }) : { step: "unchanged" };
  switch (layers.step) {
    case "refused": return 2;
    case "added":
    case "renamed":
    case "unchanged": break;
    default: return isNever(layers);
  }
  // Counted before the snapshots, which may change nothing it reads; printed once the new base is written.
  const unreported = replaced !== undefined && replaced.base !== base ? await unreportedLine({ repo, replaced }) : undefined;
  const cacheDir = baseCacheDir(state, base);
  mkdirSync(cacheDir, { recursive: true });
  // The working tree is the base right now, so check it in place: no worktree, warm caches.
  const root = git(repo, ["rev-parse", "--show-toplevel"]);
  // A folder with no project config of its own is checked in the project around it; check and rebase read this prefix.
  const prefix = pluginPrefix(root, { prefix: git(repo, ["rev-parse", "--show-prefix"]) });
  const folder = join(root, prefix);
  const plugins = PLUGINS.filter((p) => p.applies(folder));
  // One snapshot per plugin, in the order the plugins were given.
  const snapshots = await snapshotAll(folder, plugins);
  for (const [index, plugin] of plugins.entries()) {
    const snapshot = snapshots[index];
    writeFileSync(cacheFile(cacheDir, plugin), JSON.stringify(rootRelative(snapshot, { prefix })));
    console.log(`${snapshot.plugin}: base has ${counted(snapshot.diags.length, { noun: "error" })}, ${counted(snapshot.api.length, { noun: "public declaration" })} (${snapshot.ms} ms)`);
  }
  // check and rebase run the plugins in this folder, so a check from another folder compares the same projects.
  const project: ProjectFile = { version: PROJECT_VERSION, prefix };
  writeFileSync(join(cacheDir, "project.json"), JSON.stringify(project));
  recordScopes({ repo, scopesFile: join(cacheDir, "scopes.json") });
  switch (layers.step) {
    case "added":
    case "renamed": layers.write(); break;
    case "unchanged": break;
    default: isNever(layers);
  }
  if (replanned !== undefined) applyReplan(replanned, { shortBase: base.slice(0, 12) });
  // The base moves only once every snapshot and the scopes exist: a failed start keeps the previous base.
  writeFileSync(baseFile, base + "\n");
  if (unreported !== undefined) say(unreported);
  const short = base.slice(0, 12);
  console.log(`base ${short} recorded for ${repo}; run 'sarhad check ${repo}' after the agents' edits`);
  return 0;
}

interface Checkouts {
  repo: string;     // the working tree, at any subdirectory
  worktree: string; // a checkout of the base at its root
}

/** The root's node_modules, and every package's (a workspace has one per package), linked into the same place in the base worktree. */
function linkNodeModules(checkouts: Checkouts): void {
  const root = git(checkouts.repo, ["rev-parse", "--show-toplevel"]);
  const manifests = git(root, ["ls-files", "-z", "--", "**/package.json"]).split("\0").filter(Boolean);
  for (const dir of new Set([".", ...manifests.map((manifest) => dirname(manifest))])) {
    const installed = join(root, dir, "node_modules");
    const target = join(checkouts.worktree, dir, "node_modules");
    // A commit that tracks node_modules brings its own.
    const canLink = existsSync(installed) && existsSync(dirname(target)) && !existsSync(target);
    if (canLink) symlinkSync(installed, target);
  }
}

interface CommitSnapshot {
  repo: string;
  commit: string;
  prefix: string; // the folder the plugins run in, relative to the root
  plugins: Plugin[];
}

function emptySnapshot(plugin: Plugin): Snapshot {
  return { plugin: plugin.id, api: [], diags: [], ms: 0, entries: [] };
}

/** The plugins' snapshots of a commit, from a checkout of it, with paths relative to its root's `prefix` folder as start writes them. */
async function snapshotOfCommit(at: CommitSnapshot): Promise<Snapshot[]> {
  const root = git(at.repo, ["rev-parse", "--show-toplevel"]);
  const worktree = mkdtempSync(join(tmpdir(), "swarm-base-"));
  try {
    // A post-checkout hook has nothing to do in a throwaway checkout, and a failing one would fail the run.
    git(at.repo, ["-c", "core.hooksPath=/dev/null", "worktree", "add", "--detach", "-q", worktree, at.commit]);
    try {
      linkNodeModules({ repo: at.repo, worktree });
      // Snapshot the same folder of the commit that the base's plugins ran in, so paths line up; absent there means an empty base.
      const folder = join(worktree, at.prefix);
      if (!existsSync(folder)) return at.plugins.map((p) => emptySnapshot(p));
      const added = at.plugins.every((p) => p.applies(folder)) ? [] : copyProjectFiles(join(root, at.prefix), { to: folder });
      const applying = at.plugins.filter((p) => p.applies(folder));
      const taken = await snapshotAll(folder, applying);
      return at.plugins.map((p) => {
        const snapshot = taken.find((one) => one.plugin === p.id);
        if (snapshot === undefined) return emptySnapshot(p);
        // An error inside an added project file is new: the commit never held that file.
        return { ...snapshot, diags: snapshot.diags.filter((diag) => !added.includes(diag.file)) };
      });
    } finally { git(at.repo, ["worktree", "remove", "--force", worktree]); }
  } finally { rmSync(worktree, { recursive: true, force: true }); }
}

interface AbsorbedByOptions extends BranchOnlyPathsOptions {
  /** The base's recorded scope files, file name -> text. */
  recorded: Record<string, string>;
}

/** The files the branch's own commits in base..onto change in the end, formatting aside, and which of it is CREEP check would stop reporting. */
async function absorbedBy(repo: string, options: AbsorbedByOptions): Promise<{ files: string[]; creep: CreepRow[] }> {
  const { base, onto, recorded } = options;
  const ownStart = ownWorkStart(repo, options);
  const changed = commitChanges(repo, { base: ownStart, to: onto });
  const own = await diffChanges(changed);
  const structural = own.filter((change) => change.type !== "cosmetic");
  const files = structural.flatMap(({ file, oldFile = file }) => [file, oldFile]);
  const sinceBase = ownStart === base ? own : await diffChanges(commitChanges(repo, { base, to: onto }));
  return { files, creep: absorbedCreep(own, { sinceBase, recorded }) ?? [] };
}

interface Rebase {
  onto: string;
  repo: string;
}

/**
 * After the agents' commits were rebased onto `onto`, the base moves there, so the commits it brings in are not
 * reported as the agents' work. The scopes stay as start recorded them; a re-run start would instead take the
 * agents' own commits as the base and report clean whatever they did.
 */
async function rebase(cmd: Rebase): Promise<number> {
  const repo = preflight(cmd.repo);
  const state = stateDir(repo);
  const baseFile = join(state, "base");
  if (!existsSync(baseFile)) {
    console.error(`sarhad: no base for ${repo}; run 'sarhad start ${repo}' first`);
    return 2;
  }
  const base = readFileSync(baseFile, "utf8").trim();
  const baseShort = base.slice(0, 12);
  const root = git(repo, ["rev-parse", "--show-toplevel"]);
  const project = parseProject(unsafeReadProject(baseCacheDir(state, base)));
  if (!project.ok) {
    console.error(`sarhad: base ${baseShort} ${project.reason}; commit or discard any uncommitted edits, then run 'sarhad start ${root}' again`);
    return 2;
  }
  // The folder the base's plugins ran in; a base from before project.json ran them in the folder given.
  const prefix = pluginPrefix(root, { prefix: project.prefix ?? git(repo, ["rev-parse", "--show-prefix"]) });
  const recordedScopes = join(baseCacheDir(state, base), "scopes.json");
  if (!existsSync(recordedScopes)) {
    console.error(`sarhad: no scopes recorded for base ${baseShort}; run 'sarhad start ${repo}' again`);
    return 2;
  }
  // Edits left uncommitted at start live only in the snapshot commit, which no rebase carries along.
  if (git(repo, ["log", "-1", "--format=%s", base]) === SNAPSHOT_MESSAGE) {
    console.error(`sarhad: base ${baseShort} holds edits that were not committed when start ran, and a rebase cannot carry them; run 'sarhad check ${repo}', commit the edits, then run 'sarhad start ${repo}' again before rebasing`);
    return 2;
  }
  const resolved = spawnSync("git", ["-C", repo, "rev-parse", "--verify", "-q", `${cmd.onto}^{commit}`], { encoding: "utf8" });
  if (resolved.status !== 0) {
    console.error(`sarhad: ${cmd.onto} names no commit`);
    return 2;
  }
  const onto = resolved.stdout.trim();
  const ontoShort = onto.slice(0, 12);
  // Forward only: a base moved back, or sideways, would report the commits between as the agents' work, or hide them.
  if (!isAncestor(repo, { older: base, newer: onto })) {
    console.error(`sarhad: ${cmd.onto} (${ontoShort}) does not hold base ${baseShort}; the base only moves forward, onto the commit the branch was rebased onto`);
    return 2;
  }
  if (!isAncestor(repo, { older: onto, newer: "HEAD" })) {
    console.error(`sarhad: HEAD is not on ${cmd.onto} (${ontoShort}); run 'git rebase ${cmd.onto}' first`);
    return 2;
  }
  if (onto === base) {
    console.log(`base ${baseShort} is already ${cmd.onto}; nothing to move`);
    return 0;
  }
  // Onto is HEAD: the commits moving the base are the agent's own, so refuse any that no scope claims rather than absorb it.
  const recordedFiles = recordedScopeFiles(recordedScopes);
  if (recordedFiles === undefined) {
    console.error(unreadableScopes(root, { base: baseShort }));
    return 2;
  }
  const range = { base, onto, head: git(repo, ["rev-parse", "--symbolic-full-name", "HEAD"]), ontoName: cmd.onto };
  const taken = upstreamOf(repo, { base });
  // The reflog shows the branch took all of its commits from the ref named: none is its own.
  const tookOnto = taken !== undefined && [taken.ref, taken.onto].includes(cmd.onto);
  let absorbedWarning: string | undefined;
  if (tookOnto) absorbedWarning = undefined;
  else if (onto === git(repo, ["rev-parse", "HEAD"])) {
    const parsedScopes = parseScopes(recordedFiles);
    if (!parsedScopes.ok) {
      console.error(`sarhad: ${parsedScopes.message}; the scopes recorded for base ${baseShort} do not parse, so rebase cannot tell CREEP from the commits it brings in`);
      return 2;
    }
    // A container claims nothing, as in check: its leaves do. Nor does a scope that grants nothing.
    const containers = containersOf(agentsOf(recordedFiles));
    const claiming = parsedScopes.scopes.filter((scope) => !containers.has(scope.agent) && grantsSomething(scope));
    const absorbed = await absorbedBy(repo, { ...range, recorded: recordedFiles });
    const own = new Set(absorbed.files);
    const unclaimed = branchOnlyPaths(repo, range).filter((path) => own.has(path) && !claiming.some((scope) => scope.re.test(path)));
    const listed = new Set(unclaimed);
    const refused = absorbed.creep.filter(({ change }) => !listed.has(change.file) && !listed.has(change.oldFile ?? change.file));
    if (unclaimed.length > 0) {
      const count = counted(unclaimed.length, { noun: "path" });
      console.error(`sarhad: rebase would move the base over ${count} no scope claims: CREEP it would absorb`);
      for (const path of unclaimed) console.error(`  ${path}`);
      console.error(`sarhad: nothing moved; add each path to the agent's scope in .scopes/ and run 'sarhad start ${repo} --replan' (rebase keeps the scopes start recorded), or revert the commit`);
    }
    if (refused.length > 0) {
      const count = counted(refused.length, { noun: "change" });
      console.error(`sarhad: rebase would move the base over ${count} no scope allows: CREEP it would absorb`);
      for (const { change, why } of refused) console.error(`  ${change.file}::${change.path} (${why})`);
      console.error(`sarhad: nothing moved; fix or revert the change in a new commit, or widen the scope in .scopes/ and run 'sarhad start ${repo} --keep-base --replan', then rebase again; a plain 'sarhad start ${repo}' accepts the change as it is`);
    }
    if (unclaimed.length > 0 || refused.length > 0) {
      if (taken !== undefined) {
        const [commits, those] = taken.count === 1 ? ["1 commit", "it is"] : [`${taken.count} commits`, "they are"];
        console.error(`sarhad: ${commits} since base ${baseShort} also on ${taken.ref}: run 'sarhad rebase ${taken.onto}' first if ${those} not this branch's own`);
      }
      return 2;
    }
  } else if (!isHeldElsewhere(repo, range)) {
    // No other branch holds onto, so the commits are this branch's own, as with HEAD; the base still moves.
    const { creep } = await absorbedBy(repo, { ...range, recorded: recordedFiles });
    const names = creep.map(({ change }) => `${change.file}::${change.path}`);
    const listed = names.join(", ");
    const count = counted(creep.length, { noun: "CREEP change" });
    if (creep.length > 0) absorbedWarning = `WARN base ${baseShort} replaced: check no longer reports the ${count} since it: ${listed}`;
  }
  const cacheDir = baseCacheDir(state, onto);
  mkdirSync(cacheDir, { recursive: true });
  const plugins = PLUGINS.filter((p) => p.applies(join(root, prefix)));
  // One snapshot per plugin, in the order the plugins were given.
  const snapshots = await snapshotOfCommit({ repo, commit: onto, prefix, plugins });
  for (const [index, plugin] of plugins.entries()) {
    const snapshot = snapshots[index];
    writeFileSync(cacheFile(cacheDir, plugin), JSON.stringify(rootRelative(snapshot, { prefix })));
    console.log(`${plugin.id}: new base has ${counted(snapshot.diags.length, { noun: "error" })}, ${counted(snapshot.api.length, { noun: "public declaration" })} (${snapshot.ms} ms)`);
  }
  const movedProject: ProjectFile = { version: PROJECT_VERSION, prefix };
  writeFileSync(join(cacheDir, "project.json"), JSON.stringify(movedProject));
  // The first record wins over any start run at the new base, so moving the base never widens a scope.
  const ontoScopes = join(cacheDir, "scopes.json");
  const ontoRecord = existsSync(ontoScopes) ? readRecord(ontoScopes) : undefined;
  // An onto record with no files is not a plan: it takes the base's record whole.
  if (ontoRecord === undefined || Object.keys(ontoRecord.files).length === 0) copyFileSync(recordedScopes, ontoScopes);
  else {
    const replans = Math.max(ontoRecord.replans, readRecord(recordedScopes).replans);
    if (replans !== ontoRecord.replans) writeRecord(ontoScopes, { files: ontoRecord.files, replans });
  }
  writeFileSync(baseFile, onto + "\n");
  const brought = git(repo, ["rev-list", "--count", `${base}..${onto}`]);
  const commitNoun = Number(brought) === 1 ? "commit" : "commits";
  if (absorbedWarning !== undefined) say(absorbedWarning);
  console.log(`base moved ${baseShort} -> ${ontoShort} (${brought} ${commitNoun} brought in), scopes kept from ${baseShort}; run 'sarhad check ${repo}'`);
  return 0;
}

interface DeclarationOfOptions {
  top: string;
  /** The changed file, relative to the work tree top. */
  file: string;
  /** The top-level entity's name. */
  name: string;
}

/** The span of the top-level entity `name` in `file` as it is now; undefined when no grammar or no such entity. */
async function declarationOf(options: DeclarationOfOptions): Promise<Declaration | undefined> {
  const file = join(options.top, options.file);
  const entities = await extract(file, readFileSync(file, "utf8"));
  const entity = entities?.find((found) => found.path === options.name && !found.parent);
  return entity ? { file, startLine: entity.startLine, endLine: entity.endLine } : undefined;
}

/** A path with its symlinks resolved, or as given when it cannot be: a language server may answer either form. */
function realPath(path: string): string {
  try {
    return realpathSync.native(path);
  } catch {
    return path;
  }
}

/** A definition answers in milliseconds; a server that takes longer is stuck, and the hint stays. */
const LSP_REQUEST_MS = 10_000;

/** Files the TypeScript language server reads: TypeScript and JavaScript, with their module variants. */
const SCRIPT = /\.[cm]?[jt]sx?$/;

type HintRow = Pick<Change, "file" | "top" | "type"> & { sig: boolean; api?: { before?: string; after?: string } };

interface SignatureHintsOptions {
  repo: string;
  rows: HintRow[];
  scopes: Scope[];
  /** Whether the TypeScript plugin applies, so its language server can narrow the hints. */
  narrow: boolean;
}

/** A changed signature, the files outside every scope that name it, and those of them the server may rule out. */
interface HintCandidate {
  row: HintRow;
  outside: string[];
  narrowable: string[];
}

interface ImplementedInOptions {
  name: string;
}

/** Whether a project file has a declaration that `implements` the named type, where an added member can clash. */
async function implementedIn(top: string, options: ImplementedInOptions): Promise<boolean> {
  const { name } = options;
  const verdicts = await Promise.all(filesMentioning(top, { name }).map((file) => {
    let text: string;
    try { text = readFileSync(join(top, file), "utf8"); } catch { return false; }
    return implementsType(file, { text, name });
  }));
  return verdicts.includes(true);
}

/**
 * One warning per changed signature that files outside every scope name, found by `git grep -w`. When the
 * TypeScript plugin applies, a script file is left out once the language server shows that every mention in
 * it resolves to another declaration; a deleted entity has no declaration, so its hint stays textual.
 */
async function signatureHints(options: SignatureHintsOptions): Promise<string[]> {
  const { repo, scopes } = options;
  const top = git(repo, ["rev-parse", "--show-toplevel"]);
  // An added optional member breaks no user, so a modified row that only added one gets no hint, unless a class implements it.
  const changedSignatures = (await Promise.all(options.rows.map(async (row) => {
    const onlyOptional = row.sig && row.type === "modified" && row.api !== undefined && await onlyOptionalAdded(row.api.before, { after: row.api.after });
    return row.sig && (!onlyOptional || await implementedIn(top, { name: row.top })) ? row : undefined;
  }))).filter((row): row is HintRow => row !== undefined);
  const candidates = changedSignatures.map((row): HintCandidate => {
    const outside = filesMentioning(top, { name: row.top }).filter((hit) => hit !== row.file && !hit.startsWith(".scopes/") && !inAnyScope(hit, scopes));
    const narrowable = options.narrow && row.type !== "deleted" ? outside.filter((hit) => SCRIPT.test(hit)) : [];
    return { row, outside, narrowable };
  });
  const needsServer = candidates.some((candidate) => candidate.narrowable.length > 0);
  const channel = needsServer ? tscChannel({ tscPath: config.tscPath, cwd: top }) : undefined;
  const session = channel ? await openSession({ channel, rootUri: pathToFileURL(top).href, timeoutMs: LSP_REQUEST_MS }) : undefined;
  try {
    const opened = new Set<string>();
    const kept = await Promise.all(candidates.map((candidate) => keptHits(candidate, { repo, top, session, opened })));
    const warns: string[] = [];
    for (const [index, candidate] of candidates.entries()) {
      const files = kept[index] ?? candidate.outside;
      const labelled = files.map((file) => withMentionLines(top, { name: candidate.row.top, file }));
      const list = labelled.join(", ");
      if (files.length > 0) warns.push(`${candidate.row.top} sig changed; mentioned outside every scope in ${list}`);
    }
    return warns;
  } finally {
    await session?.close();
  }
}

interface KeptHitsOptions {
  repo: string;
  top: string;
  session: Session | undefined;
  /** Files already sent to the server with didOpen, shared by every candidate. */
  opened: Set<string>;
}

/** The candidate's outside files, less those the server shows use another symbol of the same name. */
async function keptHits(candidate: HintCandidate, options: KeptHitsOptions): Promise<string[]> {
  const { session } = options;
  if (!session || candidate.narrowable.length === 0) return candidate.outside;
  const declaration = await declarationOf({ top: options.top, file: candidate.row.file, name: candidate.row.top });
  if (!declaration) return candidate.outside;
  const verdicts = await Promise.all(candidate.narrowable.map((hit) => {
    const file = resolve(options.top, hit);
    const text = readFileSync(file, "utf8");
    return namesOtherSymbol({ session, file, text, name: candidate.row.top, declaration, realPath, opened: options.opened });
  }));
  const dropped = new Set(candidate.narrowable.filter((_, index) => verdicts[index]));
  return candidate.outside.filter((hit) => !dropped.has(hit));
}

interface MentionLinesOptions {
  name: string;
  file: string;
}

/**
 * A file path followed by the 1-based lines that mention `name` as a whole word, such as `src/a.ts:3,17`; just the path
 * when git names no line. Literal pathspecs and NUL output keep an odd file name intact, and `--no-column` keeps a repo
 * with grep.column set from changing the line field.
 */
function withMentionLines(top: string, options: MentionLinesOptions): string {
  const { name, file } = options;
  let text = "";
  try {
    text = git(top, ["--literal-pathspecs", ...GREP_ALONE, "--no-color", "-z", "-n", "-h", "-w", "-F", "--untracked", "--no-column", "-e", name, "--", file]);
  } catch { /* no line matches */ }
  // With -z and -h each row is `<line>\0<text>`; the text never holds a newline, so rows split on newlines.
  const rows = text.split("\n");
  const numbers: string[] = [];
  for (const row of rows) {
    if (row.includes("\0")) numbers.push(row.slice(0, row.indexOf("\0")));
  }
  const listed = numbers.join(",");
  return numbers.length > 0 ? `${file}:${listed}` : file;
}

async function check(input: string, asJson: boolean): Promise<number> {
  const repo = preflight(input);
  const state = stateDir(repo);
  const baseFile = join(state, "base");
  if (!existsSync(baseFile)) throw new Error(`no base for ${repo}; run 'sarhad start ${repo}' first`);
  const base = readFileSync(baseFile, "utf8").trim();
  // git gc can prune an unreferenced snapshot base; name it here rather than let git's own fatal line through.
  const shortBase = base.slice(0, 12);
  try {
    git(repo, ["cat-file", "-e", `${base}^{commit}`]);
  } catch {
    console.error(`sarhad: recorded base ${shortBase} cannot be read (pruned by git gc?); commit or discard the changes, delete ${baseFile} and run 'sarhad start ${repo}' again`);
    return 2;
  }
  const cacheDir = baseCacheDir(state, base);
  const root = git(repo, ["rev-parse", "--show-toplevel"]);
  const project = parseProject(unsafeReadProject(cacheDir));
  if (!project.ok) {
    console.error(`sarhad: base ${shortBase} ${project.reason}; commit or discard any uncommitted edits, then run 'sarhad start ${root}' again`);
    return 2;
  }
  /**
   * The folder start ran the plugins in: check runs them there too, so its API and paths match the base's. A base
   * recorded in a folder with no project config of its own runs them in the project around it, rebuilt from git.
   */
  const prefix = pluginPrefix(root, { prefix: project.prefix ?? git(repo, ["rev-parse", "--show-prefix"]) });

  const changedFiles = fileChanges(repo, base);
  const changes = await diffChanges(changedFiles);
  const scopesFile = join(cacheDir, "scopes.json");
  const baseShort = base.slice(0, 12);
  if (!existsSync(scopesFile)) throw new Error(`no scopes recorded for base ${baseShort}; run 'sarhad start ${repo}' again`);
  const recordedFiles = recordedScopeFiles(scopesFile);
  if (recordedFiles === undefined) {
    console.error(unreadableScopes(root, { base: shortBase }));
    return 2;
  }
  const recorded = { files: recordedFiles };
  const { replans } = readRecord(scopesFile);
  const parsed = parseScopes(recorded.files);
  if (!parsed.ok) {
    // The base's record is kept on re-runs at the same HEAD, so only a new commit clears it.
    console.error(`sarhad: ${parsed.message}; fix .scopes, commit, then run 'sarhad start ${repo}' again`);
    return 2;
  }
  const scopes = parsed.scopes;
  // A container claims nothing: its leaves do. Hints and scope warnings below still see every scope.
  const containers = containersOf(agentsOf(recorded.files));
  const claimingScopes = scopes.filter((scope) => !containers.has(scope.agent));
  // Change paths are repo-root relative; plugins report paths relative to their folder. Prefix them so both match.
  function rootRel(snapshot: Snapshot): Snapshot {
    return rootRelative(snapshot, { prefix });
  }

  // Plugins: base from the cache written at start; a worktree only if it is missing.
  const folder = join(root, prefix);
  const plugins = PLUGINS.filter((p) => p.applies(folder));
  let cached: (Snapshot | undefined)[];
  try {
    cached = plugins.map((p) => {
      if (!existsSync(cacheFile(cacheDir, p))) return undefined;
      const snap: Snapshot = JSON.parse(readFileSync(cacheFile(cacheDir, p), "utf8"));
      return snap;
    });
  } catch {
    console.error(`sarhad: base ${shortBase} has an unreadable plugin cache; run 'sarhad start ${root}' again`);
    return 2;
  }
  const missing = plugins.filter((_, i) => !cached[i]);
  const baseSnaps: Snapshot[] = [];
  // The cache is already repo-root relative.
  for (const snap of cached) if (snap) baseSnaps.push(snap);
  const nowSnaps = (await snapshotAll(folder, plugins)).map(rootRel);
  if (missing.length) {
    console.error(`WARN no cached base for ${baseShort}; rebuilding it from git, without untracked or ignored files. Run 'sarhad start' before the edits for an exact base`);
    for (const snap of await snapshotOfCommit({ repo, commit: base, prefix, plugins: missing })) baseSnaps.push(rootRel(snap));
  }

  type ApiChange = { plugin: string; file: string; path: string; before?: string; after?: string };
  const apiChanges: ApiChange[] = [];
  const errors: (Diag & { plugin: string })[] = [];
  for (const now of nowSnaps) {
    const was = baseSnaps.find((s) => s.plugin === now.plugin)!;
    const idx = (a: ApiEntry[]) => new Map(a.map((e) => [`${e.file}|${e.path}`, e.decl]));
    const [b, a] = [idx(was.api), idx(now.api)];
    for (const k of new Set([...b.keys(), ...a.keys()])) {
      if (sameApi(b.get(k), { after: a.get(k) })) continue;
      const [file, path] = k.split("|");
      apiChanges.push({ plugin: now.plugin, file, path, before: b.get(k), after: a.get(k) });
    }
    errors.push(...newDiags(was.diags, now.diags).map((d) => ({ ...d, plugin: now.plugin })));
  }

  // ---- assemble ----
  interface ApiKey { file: string; path: string }
  /** Whether the tsc plugin's snapshot lists the entity's API. False when the plugin did not run. */
  function apiListed(snaps: Snapshot[], entity: ApiKey): boolean {
    return snaps.some((s) => s.plugin === "tsc" && s.api.some((e) => e.file === entity.file && e.path === entity.path));
  }
  const structural = changes.filter((c) => c.type !== "cosmetic");
  const rows = structural.map((c) => {
    const verdict = claims(c, claimingScopes);
    const api = isMember(c) ? undefined : apiChanges.find((a) => a.file === c.file && a.path === c.top);
    /** A body-only edit of a function initializer changes the header text, not the API the tsc plugin lists on both sides. */
    // A member's API belongs to its container's declaration, so the container decides.
    const top = { file: c.file, path: c.top };
    const containerApi = apiChanges.some((a) => a.file === c.file && a.path === c.top);
    const bodyOnly = !!c.initializerBodyOnly && !containerApi && apiListed(baseSnaps, top) && apiListed(nowSnaps, top);
    const sig = c.exported && c.type !== "added" && ((c.headerChanged && !bodyOnly) || !!api || c.type !== "modified");
    const overlap = c.path === TOP_LEVEL ? sharesTopLevel(c, { agents: verdict.agents, scopes: claimingScopes }) : verdict.agents.length > 1;
    return { ...c, before: undefined, after: undefined, agents: verdict.agents, why: verdict.why,
      creep: verdict.agents.length === 0, overlap, sig, api };
  });
  const shown = new Set(rows.filter((r) => r.api).map((r) => `${r.file}|${r.top}`));
  // A rename or move removes the old declaration from the API; that is the same change, not a second one.
  for (const { file, oldFile = file, oldTop } of rows) if (oldTop) shown.add(`${oldFile}|${oldTop}`);
  // A member's CREEP is already its container's CREEP: report it once.
  const creepTops = new Set<string>();
  for (const row of rows) if (row.creep && !isMember(row)) creepTops.add(`${row.file}|${row.top}`);
  for (const row of rows) {
    const isRepeat = isMember(row) && creepTops.has(`${row.file}|${row.top}`);
    if (row.creep && isRepeat) Object.assign(row, { creep: false, why: "see container" });
  }
  /** A guess, not attribution: when exactly one agent was scoped to a CREEP's file, or to either end of a move, it most likely strayed there. */
  const suspects = new Map<string, string>();
  for (const row of rows) {
    if (!row.creep) continue;
    const files = [row.file, row.oldFile ?? row.file];
    const scoped = new Set<string>();
    for (const scope of claimingScopes) if (files.some((file) => scope.re.test(file))) scoped.add(scope.agent);
    if (scoped.size === 1) suspects.set(`${row.file}|${row.path}`, [...scoped][0]);
  }
  const reported = rows.map((row) => {
    const suspect = suspects.get(`${row.file}|${row.path}`);
    return suspect ? { ...row, suspect } : row;
  });
  // The hint names the file the agent's scope is in now; a recorded name is the fallback. It ends in a replan, so none is given while that is refused.
  const planNow = scopesNow(repo);
  const currentNames = Object.keys(planNow?.texts ?? {});
  const hints = planNow !== undefined && planNow.refused.length > 0 ? [] : planHints(reported, {
    scopes: claimingScopes,
    scopeFiles: [...currentNames, ...Object.keys(recorded.files)],
    currentScopeFiles: currentNames,
    containers: scopes.filter((scope) => containers.has(scope.agent)),
  });
  const orphanApi = apiChanges.filter((a) => !shown.has(`${a.file}|${a.path}`)
    && !rows.some((r) => r.file === a.file && r.top === a.path && (r.type === "added" || r.type === "deleted")));
  // Hints: files mentioning a changed signature that no scope covers. Textual, so a hint only;
  // the compiler errors below are the evidence.
  const warns = await signatureHints({ repo, rows, scopes, narrow: plugins.some((plugin) => plugin.id === "tsc") });
  /** A snapshot base is one commit on top of the HEAD start ran at, so the test is on that HEAD. */
  const onHead = git(repo, ["log", "-1", "--format=%s", base]) === SNAPSHOT_MESSAGE ? `${base}^` : base;
  // A base HEAD moved past was kept with --keep-base; a plain --replan there would record a new base instead.
  const headMoved = git(repo, ["rev-parse", onHead]) !== git(repo, ["rev-parse", "HEAD"]);
  const keptPastHead = headMoved && isAncestor(repo, { older: onHead, newer: "HEAD" });
  if (!isAncestor(repo, { older: onHead, newer: "HEAD" })) {
    warns.unshift(`base ${shortBase} is not an ancestor of HEAD (rewritten by a rebase or amend?), so check reports every difference from it as an edit; 'sarhad rebase' cannot move a base HEAD does not hold`);
  } else if (onHead === base) {
    // A snapshot base is skipped: 'rebase' refuses it, so the hint would name a command that cannot run.
    const upstream = upstreamOf(repo, { base });
    const single = upstream?.count === 1;
    const commits = single ? "commit" : "commits";
    const verb = single ? "is" : "are";
    if (upstream) warns.unshift(`${upstream.count} ${commits} since base ${shortBase} ${verb} also on ${upstream.ref}; if you rebased or merged it in, run 'sarhad rebase ${upstream.onto}'`);
  }
  for (const row of rows) {
    // A suppression inside a member also shows in its container: the container names only the copies its members do not account for.
    const inside = rows.filter((other) => other.file === row.file && other.path.startsWith(`${row.path}::`));
    const outermost = inside.filter((member) => !inside.some((other) => member.path.startsWith(`${other.path}::`)));
    const accounted: string[] = [];
    for (const member of outermost) accounted.push(...member.newSuppressions);
    const own = row.newSuppressions.filter((comment) => {
      const at = accounted.indexOf(comment);
      if (at < 0) return true;
      accounted.splice(at, 1);
      return false;
    });
    const comments = own.join(", ");
    if (own.length > 0) warns.push(`new suppression in ${row.file}::${row.path}: ${comments}`);
  }
  for (const e of errors.filter((e) => !inAnyScope(e.file, scopes))) warns.push(`new ${e.plugin} error outside every scope: ${e.file}:${e.line} ${e.code}`);
  // One line emitting the same diagnostic many times is one warning.
  const replanTimes = replans === 1 ? "once" : `${replans} times`;
  const replanWarnings = replans > 0
    ? [`scopes of base ${shortBase} were replaced by 'sarhad start --replan' ${replanTimes}; changes are judged by the last plan`]
    : [];
  const warnings = [...replanWarnings, ...staleScopeWarnings(repo, { now: planNow, recorded: recorded.files, keepBase: keptPastHead }), ...countRepeats(warns)];
  const cosmetic = changes.filter((c) => c.type === "cosmetic").map((c) => `${c.file}::${c.path}`);
  const creep = rows.filter((r) => r.creep).length;
  // Two scopes on one file the base lacks, planned or added since, are an ERROR, as `scopes` reports; overlap on files the base holds stays a scopes-only finding.
  const baseFiles = git(repo, ["ls-tree", "-r", "-z", "--name-only", "--full-tree", base]).split("\0").filter(Boolean);
  const atBase = new Set(baseFiles);
  const added = new Set<string>();
  for (const change of changedFiles) if (!atBase.has(change.file)) added.add(change.file);
  const scopeErrors: Finding[] = [];
  for (const finding of scopeFindings({ scopes, files: baseFiles })) {
    const isPlanned = finding.file !== undefined && !atBase.has(finding.file) && !added.has(finding.file);
    if (finding.level === "ERROR" && isPlanned) scopeErrors.push(finding);
  }
  for (const finding of scopeFindings({ scopes, files: [...baseFiles, ...added] })) {
    const isAdded = finding.file !== undefined && added.has(finding.file);
    if (finding.level === "ERROR" && isAdded) scopeErrors.push(finding);
  }
  const exit = creep || errors.length || scopeErrors.length ? 1 : 0;
  // Each orchestrator's part, beside the verdict and never instead of it: a stray edit can sit outside every part.
  const subtotals = containers.size > 0 ? subtotalsOf(rows, { scopes, containers, errors }) : undefined;

  if (asJson) {
    const changeRows = reported.map((row) => ({ ...row, oldTop: undefined }));
    console.log(JSON.stringify({ base, replans, changes: changeRows, planHints: hints, cosmetic, apiChanges, newErrors: errors, scopeErrors, warnings, ...(subtotals ? { subtotals } : {}),
      timings: Object.fromEntries(nowSnaps.map((s) => [s.plugin, s.ms])), exit }, null, 2));
    return exit;
  }
  for (const [file, fileRows] of Map.groupBy(reported, (r) => r.file)) {
    say(paint("bold", file));
    for (const r of fileRows) {
      const mark = { added: "+", deleted: "-", renamed: ">", moved: ">", modified: r.sig ? "!" : "~", cosmetic: "" }[r.type];
      const what = r.type === "added" ? `new${r.exported ? "" : ", unexported"}`
        : r.type === "renamed" || r.type === "moved" ? `${r.type} from ${r.type === "moved" ? r.oldFile + "::" : ""}${r.oldPath}`
        : r.type === "deleted" ? "deleted" : r.path === "<top-level>" ? "imports/statements" : r.sig ? "sig" : "body";
      // A modified top-level row names the parts that changed, each with its own counts.
      const changedParts = [
        r.imports?.changed && `imports +${r.imports.linesAdded}/-${r.imports.linesRemoved}`,
        r.statements?.changed && `statements +${r.statements.linesAdded}/-${r.statements.linesRemoved}`,
      ].filter(Boolean);
      const parts = changedParts.join(", ");
      const size = mark === "~" && r.path === "<top-level>" && parts ? parts : mark === "~" ? `${what} +${r.linesAdded}/-${r.linesRemoved}` : what;
      const suspect = "suspect" in r ? ` suspect: ${r.suspect}` : "";
      const overlapping = r.agents.join(", ");
      const flag = r.creep ? `CREEP (${r.why})${suspect}` : r.why === "see container" ? "(container CREEP)" : r.overlap ? `OVERLAP (${overlapping})` : "";
      const name = r.path.padEnd(18);
      const detail = size.padEnd(18);
      say(`  ${mark} ${name} ${detail} ${flag}`);
      if (r.api && r.type !== "added") say(`      api: ${apiDelta(r.api.before, { after: r.api.after })}`);
    }
    const hint = hints.find((h) => h.file === file);
    if (hint) say(planHintLine(hint, { repo: input, keepBase: keptPastHead }));
  }
  for (const a of orphanApi) console.log(`API changed with no edit to it: ${a.file} ${a.path}: ${apiDelta(a.before, { after: a.after })}`);
  if (cosmetic.length) console.log(`cosmetic only, ignored: ${cosmetic.join(", ")}`);
  for (const s of nowSnaps) {
    const es = errors.filter((e) => e.plugin === s.plugin);
    const where = es.map((e) => `${e.file}:${e.line} ${e.code}`);
    const joined = where.join(", ");
    const listed = es.length ? `  ${joined}` : "";
    say(`${s.plugin}: +${counted(es.length, { noun: "error" })}${listed}  (${s.ms} ms)`);
  }
  for (const warning of warnings) say(`WARN ${warning}`);
  printFindings(scopeErrors);
  if (subtotals) for (const line of subtotalLines(subtotals)) say(line);
  const short = base.slice(0, 12);
  const errorWord = errors.length === 1 ? "error" : "errors";
  const changeWord = rows.length === 1 ? "change" : "changes";
  const scopeNote = scopeErrors.length ? `, ${scopeErrors.length} scope ERROR` : "";
  const verdict = exit
    ? `result: ${creep} CREEP, ${errors.length} new ${errorWord}${scopeNote}`
    : rows.length ? `result: clean; ${rows.length} ${changeWord} since base ${short}` : `result: clean; no changes since base ${short}`;
  say(verdict);
  return exit;
}

async function splitCommand(cmd: Extract<Command, { kind: "split" }>): Promise<number> {
  const repo = preflight(cmd.repo);
  const outcome = await split(cmd, { repo });
  if (outcome.exit === 2) {
    console.error(`sarhad: ${outcome.stderr}`);
    return 2;
  }
  process.stdout.write(outcome.stdout);
  return 0;
}

function run(cmd: Command): Promise<number> {
  if (cmd.kind === "help") { process.stdout.write(helpText(cmd.topic)); return Promise.resolve(0); }
  if (cmd.kind === "version") { console.log(`sarhad ${version()}`); return Promise.resolve(0); }
  if (cmd.kind === "start") return start(cmd.repo, { replan: cmd.replan, keepBase: cmd.keepBase });
  if (cmd.kind === "rebase") return rebase(cmd);
  if (cmd.kind === "scopes") return Promise.resolve(scopesCommand(cmd));
  if (cmd.kind === "split") return splitCommand(cmd);
  return check(cmd.repo, cmd.json);
}

function version(): string {
  return JSON.parse(readFileSync(fileURLToPath(new URL("../package.json", import.meta.url)), "utf8")).version;
}

async function main(): Promise<void> {
  /**
   * A reader that closes the pipe early (`| head -1`) makes the next write fail with EPIPE.
   * That is the reader's choice, so stop quietly and keep the exit code main sets.
   */
  process.stdout.on("error", (error: NodeJS.ErrnoException) => {
    if (error.code !== "EPIPE") throw error;
  });
  const parsed = parseArgs(process.argv.slice(2));
  if (!parsed.ok) {
    console.error(`sarhad: ${parsed.error.message}`);
    console.error(parsed.error.usage);
    process.exitCode = 2;
    return;
  }
  try {
    process.exitCode = await run(parsed.cmd);
  } catch (error: unknown) {
    // The first stderr line git printed, else the message; the stack only when debugging.
    const err = error as { stderr?: unknown; message?: unknown; stack?: unknown };
    const firstStderr = String(err.stderr ?? "").split("\n").find((line) => line.trim() !== "");
    console.error(`sarhad: ${firstStderr ?? String(err.message ?? error).split("\n")[0]}`);
    if (process.env.SARHAD_DEBUG === "1") console.error(err.stack);
    process.exitCode = 2;
  }
}

await main();

interface DiscardCommandOptions {
  base: string;
  files: string[];
}

/**
 * A shell command that puts `files` (paths from the top of the work tree) back as they are in `base` and touches no other
 * file: files in `base` are checked out from it, the rest are removed, and the index is reset for all of them.
 */
function discardCommand(repo: string, options: DiscardCommandOptions): string {
  const top = git(repo, ["rev-parse", "--show-toplevel"]);
  const listed = git(top, ["--literal-pathspecs", "ls-tree", "-r", "-z", "--name-only", "--full-tree", options.base, "--", ...options.files]);
  const inBase = new Set(listed.split("\0"));
  const restored = options.files.filter((file) => inBase.has(file));
  const added = options.files.filter((file) => !inBase.has(file));
  const gitAtTop = `git --literal-pathspecs -C ${shellQuote(top)}`;
  const restoredWords = shellWords(restored);
  const addedWords = shellWords(added);
  const allWords = shellWords(options.files);
  const steps: string[] = [];
  if (restored.length > 0) steps.push(`${gitAtTop} checkout ${options.base} -- ${restoredWords}`);
  if (added.length > 0) steps.push(`${gitAtTop} rm -q --cached --ignore-unmatch -- ${addedWords}`, `${gitAtTop} clean -q -f -- ${addedWords}`);
  steps.push(`${gitAtTop} reset -q -- ${allWords}`);
  return steps.join(" && ");
}

/** `texts` as shell words joined by spaces, each quoted by `shellQuote`. */
function shellWords(texts: string[]): string {
  const words = texts.map(shellQuote);
  return words.join(" ");
}
