// A scope layer joins a recorded base only when it widens nothing the base already grants.
import { outsideGlobs } from "../grant/grant.ts";
import { agentsOf, containersOf, isAncestorAgent, parentOf } from "../nest/names.ts";
import { scopeFindings } from "../overlap.ts";
import type { Finding } from "../overlap.ts";
import { parseScopes, type Scope } from "../scopes.ts";

const MAX_LEVELS = 10;

export type Refusal = { agent: string; why: string };
export type LayerOutcome = { ok: true; files: Record<string, string>; added: string[] } | { ok: false; refused: Refusal[] };

interface LayerOptions {
  current: Record<string, string>;
  changed: string[];
  tracked: string[];
}

interface RefusalLineOptions {
  base: string;
  repo: string;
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
  tracked: string[];
  orphans: Orphan[];
  refused: Set<string>;
}

interface OrphansOfOptions {
  recordedAgents: string[];
  recordedScopes: Scope[];
  currentAgents: string[];
  currentScopes: Scope[];
  changed: string[];
}

interface CompareTextOptions {
  right: string;
}

interface ByDepthThenNameOptions {
  right: string;
}

interface OverlapReasonOptions {
  finding: Finding;
  context: LayerContext;
}

interface ChildRefusalOptions {
  parent: string;
  context: LayerContext;
}

function agentOf(fileName: string): string {
  return fileName.replace(/\.ya?ml$/, "");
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

function sameFiles(recorded: Record<string, string>, current: Record<string, string>): boolean {
  const names = Object.keys(recorded);
  return names.length === Object.keys(current).length && names.every((name) => recorded[name] === current[name]);
}

interface IsUnrelatedOptions {
  other: string;
}

/** Two agents are unrelated when neither is a dotted ancestor of the other: a parent and its child may overlap by design. */
function isUnrelated(agent: string, options: IsUnrelatedOptions): boolean {
  const { other } = options;
  return !isAncestorAgent(other, { of: agent }) && !isAncestorAgent(agent, { of: other });
}

function overlapReason(agent: string, options: OverlapReasonOptions): string | undefined {
  const { finding, context } = options;
  const other = finding.agents.find((name) => name !== agent && context.recordedAgents.has(name) && isUnrelated(agent, { other: name }));
  const involvesAgent = finding.agents.includes(agent);
  const relevant = finding.file !== undefined && other !== undefined && involvesAgent;
  if (!relevant) return undefined;
  return `overlaps ${other} on ${finding.file}`;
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

/** Fails closed: two globs overlap unless neither literal prefix reaches the other and neither glob, as a path, matches the other. */
function globsOverlap(own: Scope, options: GlobsOverlapOptions): boolean {
  const { other } = options;
  const ownPrefix = literalPrefix(own.glob);
  const otherPrefix = literalPrefix(other.glob);
  if (isSegmentPrefix(ownPrefix, { of: otherPrefix }) || isSegmentPrefix(otherPrefix, { of: ownPrefix })) return true;
  return own.re.test(other.glob) || other.re.test(own.glob);
}

function overlapWith(agent: string, context: LayerContext): string | undefined {
  const ownScopes = context.currentScopes.filter((scope) => scope.agent === agent);
  const scopes = [...context.recordedScopes, ...ownScopes];
  for (const finding of scopeFindings({ scopes, files: context.tracked })) {
    const reason = overlapReason(agent, { finding, context });
    if (reason !== undefined) return reason;
  }
  // Tracked files cannot show a future file under a glob no file matches yet, so the globs themselves are compared too.
  for (const own of ownScopes) {
    const recorded = context.recordedScopes.find((scope) => isUnrelated(own.agent, { other: scope.agent }) && globsOverlap(own, { other: scope }));
    if (recorded !== undefined) return `overlaps ${recorded.agent} on ${own.glob}`;
  }
  return undefined;
}

function topLevelRefusal(agent: string, context: LayerContext): string | undefined {
  // Every glob of the agent counts, granting or not: a glob with no value still claims its file's <top-level> changes.
  const own = context.currentScopes.filter((scope) => scope.agent === agent);
  const sortedChanged = [...context.changed].sort((left, right) => compareText(left, { right }));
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

/** Changed files a recorded leaf claimed that no leaf after the layer claims, sorted by file. */
function orphansOf(options: OrphansOfOptions): Orphan[] {
  const before = leafScopes(options.recordedScopes, { agents: options.recordedAgents });
  const after = leafScopes(options.currentScopes, { agents: options.currentAgents });
  const orphans: Orphan[] = [];
  const sortedChanged = [...new Set(options.changed)].sort((left, right) => compareText(left, { right }));
  for (const file of sortedChanged) {
    const claimers: string[] = [];
    for (const scope of before) {
      if (scope.re.test(file)) claimers.push(scope.agent);
    }
    if (claimers.length === 0 || after.some((scope) => scope.re.test(file))) continue;
    orphans.push({ file, claimers: [...new Set(claimers)] });
  }
  return orphans;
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
  const { current, changed, tracked } = options;
  if (sameFiles(recorded, current)) return { ok: true, files: recorded, added: [] };
  const refused: Refusal[] = [];
  for (const fileName of Object.keys(recorded)) {
    const agent = agentOf(fileName);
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
      tracked,
      orphans: orphansOf({
        recordedAgents: [...recordedAgents],
        recordedScopes: parsedRecorded.scopes,
        currentAgents,
        currentScopes: parsedCurrent.scopes,
        changed,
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
  const sortedAdded = [...newAgents].sort((left, right) => compareText(left, { right }));
  return { ok: true, files: current, added: sortedAdded };
}

export function refusalLine(refused: Refusal[], options: RefusalLineOptions): string {
  const refusalItems = refused.map((entry) => `${entry.agent} (${entry.why})`);
  const refusalList = refusalItems.join("; ");
  return `sarhad: scopes would widen base ${options.base}: ${refusalList}; undo or narrow those scope files, then run 'sarhad start ${options.repo}' again`;
}

export function addedLine(added: string[], options: AddedLineOptions): string {
  const names = added.join(", ");
  return `scopes added to base ${options.base}: ${names}`;
}
