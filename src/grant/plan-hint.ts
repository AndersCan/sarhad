// `check`'s hint to the planner: the smallest widening of a suspect's recorded scope that would claim a file's CREEP.
import type { Change } from "../diff.ts";
import { scopeFindings } from "../overlap.ts";
import { claims, parseScopes, type Scope, TOP_LEVEL } from "../scopes.ts";
import { scopeYaml } from "../split/render.ts";

/** A `check` row: the change and its verdict. `suspect` is set only on a CREEP row whose file one claiming agent covers. */
export type HintRow = Change & { agents: string[]; creep: boolean; why: string; suspect?: string };

export interface PlanHint {
  file: string;
  /** The suspect whose scope would be widened. */
  agent: string;
  /** The recorded scope file of that agent, such as `fill-cart.yaml`. */
  scopeFile: string;
  /** `"set"` when the agent's scope on the file is keyed by the file's own path (the entry is replaced), else `"add"` (a new entry keyed by the file's path). */
  action: "set" | "add";
  /** Top-level names the edit list gains, in the order of the file's rows, each once. */
  edit: string[];
  /** Add patterns gained (`"<name>*"`), in row order, each once. */
  add: string[];
  /** The entry as one YAML line, `scopeYaml` from src/split/render.ts without its final newline. */
  entry: string;
}

export interface PlanHintsOptions {
  /** The claiming scopes `check` judged the rows by (containers left out), as recorded at `start`. */
  scopes: Scope[];
  /**
   * The scope file names (`<agent>.yaml` or `<agent>.yml`), current ones first; the first one for an agent is named.
   */
  scopeFiles: string[];
  /** The scope file names in the repo now. Two names for one agent here are a duplicate; a recorded name beside a current one is a rename. Defaults to `scopeFiles`. */
  currentScopeFiles?: string[];
  /**
   * The recorded scopes of container agents, which claim nothing. A hint is dropped when, with it applied,
   * `scopeFindings` from src/overlap.ts on `options.scopes` plus these, for the file alone, gives an ERROR it did not
   * give before: following the hint would make `sarhad scopes` fail.
   */
  containers: Scope[];
}

/** No hint once a file would gain more than this many edit names and add patterns together: that much is not a narrow plan. */
export const MAX_GAINED = 5;

type Rule = Scope["rule"];
type ScopeRule = Parameters<typeof scopeYaml>[0][string];
type Gains = { edit: string[]; add: string[] };

interface FileHintOptions {
  file: string;
  rows: HintRow[];
  plan: PlanHintsOptions;
}

interface HoldsOptions {
  before: Scope[];
  after: Scope[];
  agent: string;
}

const ADD_NAME = /^[^*?\s]+$/;

/**
 * Plans at most one hint per file. One agent named by every CREEP row, with a scope file, no dot in its name, no `*` or
 * `?` in the file's path, and one non-any, non-append scope on the file. No CREEP row moved, deleted, or at `<file>`. Gains: 1 to
 * `MAX_GAINED` names. Kept only if `claims` then gives those rows exactly that agent and the rest unchanged.
 */
export function planHints(rows: HintRow[], options: PlanHintsOptions): PlanHint[] {
  const rowsByFile = new Map<string, HintRow[]>();
  for (const row of rows) {
    const list = rowsByFile.get(row.file);
    if (list) list.push(row);
    else rowsByFile.set(row.file, [row]);
  }
  const hints: PlanHint[] = [];
  for (const [file, fileRows] of rowsByFile) {
    const hint = hintFor({ file, rows: fileRows, plan: options });
    if (hint) hints.push(hint);
  }
  return hints;
}

function hintFor(options: FileHintOptions): PlanHint | undefined {
  const { file, rows, plan } = options;
  // A scope key is a glob whose `*` and `?` cannot be escaped, so the entry would also claim other files.
  if (/[*?]/.test(file)) return undefined;
  const creepRows = rows.filter((row) => row.creep);
  const agent = creepRows[0]?.suspect;
  if (agent === undefined || creepRows.some((row) => row.suspect !== agent)) return undefined;
  if (agent.includes(".")) return undefined;
  // Both x.yaml and x.yml are current, and start refuses that, so no file is safe to hint. A recorded file beside a current one is a rename.
  const currentNames = (plan.currentScopeFiles ?? plan.scopeFiles).filter((name) => isScopeFileOf({ agent, name }));
  if (currentNames.length > 1) return undefined;
  const scopeFile = plan.scopeFiles.find((name) => isScopeFileOf({ agent, name }));
  if (scopeFile === undefined) return undefined;
  const matching = plan.scopes.filter((scope) => scope.agent === agent && scope.re.test(file));
  const recorded = matching[0];
  if (matching.length !== 1 || recorded === undefined) return undefined;
  if (recorded.rule.any || recorded.rule.append) return undefined;
  if (creepRows.some(blocksWidening)) return undefined;

  // A new test file takes `any`: its exports are the tests' own, and a name list would flag each new export as CREEP.
  const newTest = isNewTestFile({ file, rows });
  const gains = newTest ? { edit: [], add: [] } : gainsOf(rows, recorded.rule);
  if (gains === undefined) return undefined;
  const gainCount = gains.edit.length + gains.add.length;
  const narrow = gainCount > 0 && gainCount <= MAX_GAINED;
  if (!newTest && !narrow) return undefined;

  const action = recorded.glob === file ? "set" : "add";
  const rule: ScopeRule = newTest ? "any" : entryRule({ action, rule: recorded.rule, gains });
  const entry = scopeYaml({ [file]: rule }).replace(/\n$/, "");
  const parsed = parseScopes({ [scopeFile]: entry });
  if (!parsed.ok || parsed.scopes.length !== 1) return undefined;
  const parsedRule = parsed.scopes[0]?.rule;
  if (parsedRule === undefined) return undefined;

  const widened: Scope =
    action === "set"
      ? { ...recorded, rule: parsedRule }
      : { agent, glob: file, re: new RegExp(`^${escapeRe(file)}$`), rule: parsedRule };
  const after = action === "set" ? plan.scopes.map((scope) => (scope === recorded ? widened : scope)) : [...plan.scopes, widened];
  if (!holds(rows, { before: plan.scopes, after, agent })) return undefined;
  if (addsError({ file, before: plan.scopes, after, containers: plan.containers })) return undefined;

  return { file, agent, scopeFile, action, edit: gains.edit, add: patternsOf(gains.add), entry };
}

interface ErrorsOptions {
  file: string;
  scopes: Scope[];
}

/** The ERROR messages `scopeFindings` gives for the file alone. */
function errorMessages(options: ErrorsOptions): string[] {
  const findings = scopeFindings({ scopes: options.scopes, files: [options.file] });
  const messages: string[] = [];
  for (const finding of findings) {
    if (finding.level === "ERROR") messages.push(finding.message);
  }
  return messages;
}

interface AddsErrorOptions {
  file: string;
  before: Scope[];
  after: Scope[];
  containers: Scope[];
}

/** Whether the widened scopes, with the containers, give an ERROR for the file that the recorded scopes did not. */
function addsError(options: AddsErrorOptions): boolean {
  const { file, before, after, containers } = options;
  const earlier = errorMessages({ file, scopes: [...before, ...containers] });
  return errorMessages({ file, scopes: [...after, ...containers] }).some((message) => !earlier.includes(message));
}

// `.test` or `.spec` right before the extension: config.spec.helpers.ts is no test file.
const TEST_FILE = /\.(test|spec)\.[^./]+$/;

interface IsNewTestFileOptions {
  file: string;
  rows: HintRow[];
}

/** A test file created in this change: its rows say the file was created, and its name is a test file's. */
function isNewTestFile(options: IsNewTestFileOptions): boolean {
  const { file, rows } = options;
  return TEST_FILE.test(file) && rows.some((row) => row.fileCreated);
}

function blocksWidening(row: HintRow): boolean {
  return row.type === "moved" || row.type === "deleted" || row.path === "<file>";
}

/** The names and patterns the rows would add to `rule`, each once and not already held; undefined on an invalid name. */
function gainsOf(rows: HintRow[], rule: Rule): Gains | undefined {
  const edit: string[] = [];
  const add: string[] = [];
  function addEdit(name: string): void {
    if (!rule.edit.includes(name) && !edit.includes(name)) edit.push(name);
  }
  function addPattern(name: string): void {
    if (!(rule.addPrefixes ?? []).includes(name) && !add.includes(name)) add.push(name);
  }
  for (const row of rows) {
    if (!row.creep && row.why !== "see container") continue;
    const addsNestedName = row.type === "added" && row.path.includes("::");
    if (row.path === TOP_LEVEL) {
      // Import lines need no name: any right on the file claims them.
      if (row.statements?.changed !== false) addEdit(TOP_LEVEL);
    } else if (row.type === "renamed") {
      addEdit(topOf(row.oldPath ?? row.path));
      addEdit(row.top);
    } else if (row.type === "modified" || addsNestedName) {
      addEdit(row.top);
    } else if (row.type === "added") {
      if (!ADD_NAME.test(row.top)) return undefined;
      addPattern(row.top);
    }
  }
  return { edit, add };
}

function topOf(path: string): string {
  return path.split("::")[0] ?? path;
}

function patternsOf(names: string[]): string[] {
  return names.map((name) => `${name}*`);
}

interface EntryRuleOptions {
  action: "set" | "add";
  rule: Rule;
  gains: Gains;
}

/** The rule written for the entry: the recorded edit list then the gains; `add: true` kept; else the recorded then gained patterns. */
function entryRule(options: EntryRuleOptions): ScopeRule {
  const { action, rule, gains } = options;
  if (action === "add") return gains.add.length > 0 ? { edit: gains.edit, add: patternsOf(gains.add) } : { edit: gains.edit };
  const edit = [...rule.edit, ...gains.edit];
  if (rule.addPrefixes === undefined && rule.add) return { edit, add: true };
  const patterns = [...(rule.addNames ?? []), ...patternsOf(rule.addPrefixes ?? []), ...patternsOf(gains.add)];
  return patterns.length > 0 ? { edit, add: patterns } : { edit };
}

/** Whether every CREEP and `"see container"` row is claimed by exactly `agent` and every other row keeps its agents. */
function holds(rows: HintRow[], options: HoldsOptions): boolean {
  return rows.every((row) => {
    const now = claims(row, options.after).agents;
    if (row.creep || row.why === "see container") return now.length === 1 && now[0] === options.agent;
    return sameAgents({ left: claims(row, options.before).agents, right: now });
  });
}

interface SameAgentsOptions {
  left: string[];
  right: string[];
}

function sameAgents(options: SameAgentsOptions): boolean {
  const leftNames = [...options.left].sort();
  const rightNames = [...options.right].sort();
  return leftNames.join("\n") === rightNames.join("\n");
}

interface ScopeFileOfOptions {
  agent: string;
  name: string;
}

/** Whether a scope file name is `<agent>.yaml` or `<agent>.yml`. */
function isScopeFileOf(options: ScopeFileOfOptions): boolean {
  return options.name === `${options.agent}.yaml` || options.name === `${options.agent}.yml`;
}

function escapeRe(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export interface PlanHintLineOptions {
  /** The repository folder as the user gave it to `check`. */
  repo: string;
  /** The base is kept past HEAD (`start --keep-base`): a plain replan would record a new base, so the hint names `--keep-base --replan`. */
  keepBase?: boolean;
}

/**
 * The unstyled text line `check` prints after a file's last row:
 * `  plan hint (planner only; an editing agent must not edit .scopes or run start): if <agent>'s recorded scope was too narrow, <action> <entry> in .scopes/<scopeFile>, then run 'sarhad start --replan <repo>'`, or `'sarhad start --keep-base --replan <repo>'` when the base is kept past HEAD.
 */
export function planHintLine(hint: PlanHint, options: PlanHintLineOptions): string {
  const command = options.keepBase ? "sarhad start --keep-base --replan" : "sarhad start --replan";
  return `  plan hint (planner only; an editing agent must not edit .scopes or run start): if ${hint.agent}'s recorded scope was too narrow, ${hint.action} ${hint.entry} in .scopes/${hint.scopeFile}, then run '${command} ${options.repo}'`;
}
