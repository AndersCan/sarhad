// A scope layer joins a recorded base only when it widens nothing the base already grants.
import type { Change } from "../diff.ts";
import { outsideGlobs } from "../grant/grant.ts";
import { agentsOf, containersOf, isAncestorAgent, MAX_LEVELS, parentOf } from "../nest/names.ts";
import { claims, parseScopes, type Scope } from "../scopes.ts";
import { shellQuote } from "../shell.ts";


export type Refusal = { agent: string; why: string };
export type LayerOutcome = { ok: true; files: Record<string, string>; added: string[] } | { ok: false; refused: Refusal[] };

interface LayerOptions {
  current: Record<string, string>;
  changed: string[];
  /** The structural changes since the base, as check sees them. */
  pending: Change[];
}

interface RefusalLineOptions {
  base: string;
  repo: string;
  /** Options of the start command the message suggests, such as "--keep-base "; none by default. */
  flags?: string;
}

interface AddedLineOptions {
  base: string;
}

interface Orphan {
  file: string;
  claimers: string[];
}

interface LayerContext {
  currentAgents: string[];
  currentScopes: Scope[];
  recordedAgents: Set<string>;
  recordedScopes: Scope[];
  changed: string[];
  orphans: Orphan[];
  refused: Set<string>;
}

interface OrphansOfOptions {
  recordedAgents: string[];
  recordedScopes: Scope[];
  currentAgents: string[];
  currentScopes: Scope[];
  pending: Change[];
}

interface CompareTextOptions {
  right: string;
}

interface ByDepthThenNameOptions {
  right: string;
}

interface ChildRefusalOptions {
  parent: string;
  context: LayerContext;
}

function compareText(left: string, options: CompareTextOptions): number {
  if (left < options.right) return -1;
  if (left > options.right) return 1;
  return 0;
}

function byDepthThenName(left: string, options: ByDepthThenNameOptions): number {
  const depth = left.split(".").length - options.right.split(".").length;
  if (depth !== 0) return depth;
  return compareText(left, { right: options.right });
}

interface IsUnrelatedOptions {
  other: string;
}

/** Two agents are unrelated when neither is a dotted ancestor of the other: a parent and its child may overlap by design. */
function isUnrelated(agent: string, options: IsUnrelatedOptions): boolean {
  const { other } = options;
  return !isAncestorAgent(other, { of: agent }) && !isAncestorAgent(agent, { of: other });
}

/** The path segments before the first segment holding * or ?; a glob with none is literal, so all its segments. */
function literalPrefix(glob: string): string[] {
  const segments = glob.split("/");
  const wild = segments.findIndex((segment) => /[*?]/.test(segment));
  return wild < 0 ? segments : segments.slice(0, wild);
}

interface IsSegmentPrefixOptions {
  of: string[];
}

function isSegmentPrefix(prefix: string[], options: IsSegmentPrefixOptions): boolean {
  const { of } = options;
  return prefix.length <= of.length && prefix.every((segment, index) => segment === of[index]);
}

interface GlobsOverlapOptions {
  other: Scope;
}

/** Fails closed: two globs overlap unless their literal prefixes differ in some segment, where no path can match both. */
function globsOverlap(own: Scope, options: GlobsOverlapOptions): boolean {
  const { other } = options;
  const ownPrefix = literalPrefix(own.glob);
  const otherPrefix = literalPrefix(other.glob);
  return isSegmentPrefix(ownPrefix, { of: otherPrefix }) || isSegmentPrefix(otherPrefix, { of: ownPrefix });
}

function overlapWith(agent: string, context: LayerContext): string | undefined {
  const ownScopes = context.currentScopes.filter((scope) => scope.agent === agent);
  // Globs are compared, not tracked files, so a file not created yet still counts.
  for (const own of ownScopes) {
    const recorded = context.recordedScopes.find((scope) => isUnrelated(own.agent, { other: scope.agent }) && globsOverlap(own, { other: scope }));
    if (recorded !== undefined) return `overlaps ${recorded.agent} on ${own.glob}`;
  }
  return undefined;
}

function topLevelRefusal(agent: string, context: LayerContext): string | undefined {
  // Every glob of the agent counts, granting or not: a glob with no value still claims its file's <top-level> changes.
  const own = context.currentScopes.filter((scope) => scope.agent === agent);
  const sortedChanged = [...context.changed].sort();
  const file = sortedChanged.find((candidate) => own.some((scope) => scope.re.test(candidate)));
  if (file !== undefined) return `matches changed file ${file}`;
  return undefined;
}

function childRefusal(agent: string, options: ChildRefusalOptions): string | undefined {
  const { parent, context } = options;
  if (!context.currentAgents.includes(parent)) return `parent ${parent} has no scope file`;
  if (context.refused.has(parent)) return `parent ${parent} refused`;
  const outside = outsideGlobs(agent, { agents: context.currentAgents, scopes: context.currentScopes })[0];
  if (outside !== undefined) return `reaches outside ${parent}: ${outside}`;
  return undefined;
}

/** Pending changes check gives a recorded leaf before the layer and no leaf after it, sorted by file. */
function orphansOf(options: OrphansOfOptions): Orphan[] {
  const before = leafScopes(options.recordedScopes, { agents: options.recordedAgents });
  const after = leafScopes(options.currentScopes, { agents: options.currentAgents });
  const orphans: Orphan[] = [];
  for (const change of options.pending) {
    const claimers = claims(change, before).agents;
    if (claimers.length === 0 || claims(change, after).agents.length > 0) continue;
    orphans.push({ file: change.file, claimers });
  }
  return orphans.sort((left, right) => compareText(left.file, { right: right.file }));
}

interface LeafScopesOptions {
  agents: string[];
}

/** The scopes of agents that hold no other agent; a container claims nothing in check. */
function leafScopes(scopes: Scope[], options: LeafScopesOptions): Scope[] {
  const containers = containersOf(options.agents);
  return scopes.filter((scope) => !containers.has(scope.agent));
}

/** A new agent that turned a recorded leaf into a container (it is the leaf's descendant) refuses to orphan that leaf's files. */
function leafRefusal(agent: string, context: LayerContext): string | undefined {
  const orphan = context.orphans.find((candidate) => candidate.claimers.some((claimer) => isAncestorAgent(claimer, { of: agent })));
  if (orphan === undefined) return undefined;
  return `leaves ${orphan.file} unclaimed`;
}

function refusalFor(agent: string, context: LayerContext): string | undefined {
  const parts = agent.split(".");
  if (parts.includes("")) return "has an empty name part";
  if (parts.length > MAX_LEVELS) return `nests deeper than ${MAX_LEVELS} levels`;
  const parent = parentOf(agent);
  const own = parent === undefined ? topLevelRefusal(agent, context) : childRefusal(agent, { parent, context });
  return own ?? overlapWith(agent, context) ?? leafRefusal(agent, context);
}

/** Decides whether the current scope files may be added as a layer to the recorded base. */
export function addLayer(recorded: Record<string, string>, options: LayerOptions): LayerOutcome {
  const { current, changed, pending } = options;
  const refused: Refusal[] = [];
  for (const fileName of Object.keys(recorded)) {
    const agent = fileName.replace(/\.ya?ml$/, "");
    const text = current[fileName];
    if (text === undefined) refused.push({ agent, why: "removed since recorded" });
    else if (text !== recorded[fileName]) refused.push({ agent, why: "changed since recorded" });
  }
  const recordedAgents = new Set(agentsOf(recorded));
  const currentAgents = agentsOf(current);
  const uniqueCurrent = [...new Set(currentAgents)];
  const candidates = uniqueCurrent.filter((agent) => !recordedAgents.has(agent));
  const newAgents = candidates.sort((left, right) => byDepthThenName(left, { right }));
  const parsedCurrent = parseScopes(current);
  const parsedRecorded = parseScopes(recorded);
  if (!parsedCurrent.ok || !parsedRecorded.ok) {
    for (const agent of newAgents) refused.push({ agent, why: "scopes do not read" });
  } else {
    const context: LayerContext = {
      currentAgents,
      currentScopes: parsedCurrent.scopes,
      recordedAgents,
      recordedScopes: parsedRecorded.scopes,
      changed,
      orphans: orphansOf({
        recordedAgents: [...recordedAgents],
        recordedScopes: parsedRecorded.scopes,
        currentAgents,
        currentScopes: parsedCurrent.scopes,
        pending,
      }),
      refused: new Set<string>(),
    };
    for (const agent of newAgents) {
      const why = refusalFor(agent, context);
      if (why === undefined) continue;
      refused.push({ agent, why });
      context.refused.add(agent);
    }
  }
  if (refused.length > 0) {
    const sortedRefused = refused.sort((left, right) => compareText(left.agent, { right: right.agent }));
    return { ok: false, refused: sortedRefused };
  }
  const sortedAdded = [...newAgents].sort();
  return { ok: true, files: current, added: sortedAdded };
}

export function refusalLine(refused: Refusal[], options: RefusalLineOptions): string {
  const refusalItems = refused.map((entry) => `${entry.agent} (${entry.why})`);
  const refusalList = refusalItems.join("; ");
  const flags = options.flags ?? "";
  const repo = shellQuote(options.repo);
  // A plain path keeps the single-quoted command every other line prints; a path that needs quoting is printed bare, since wrapping it would nest quotes.
  const plain = repo === options.repo;
  const start = plain ? `'sarhad start ${flags}${repo}'` : `sarhad start ${flags}${repo}`;
  const replan = plain ? `'sarhad start ${flags}--replan ${repo}'` : `sarhad start ${flags}--replan ${repo}`;
  return `sarhad: scopes differ from the plan recorded on base ${options.base}: ${refusalList}; undo or narrow those scope changes, then run ${start} again, or replace the plan with ${replan}`;
}

export function addedLine(added: string[], options: AddedLineOptions): string {
  const names = added.join(", ");
  return `scopes added to base ${options.base}: ${names}`;
}
