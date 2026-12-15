// Agent names nest by dots: `a.b` is inside `a`. The name carries the tree; no file has to say so.
import type { Finding } from "../overlap.ts";

export const MAX_LEVELS = 10;

/** One agent per scope file: the file name without its .yaml or .yml extension. */
export function agentsOf(files: Record<string, string>): string[] {
  return Object.keys(files).map((fileName) => fileName.replace(/\.ya?ml$/, ""));
}

/** The enclosing agent by name, whether or not its scope file exists; undefined at the top. */
export function parentOf(agent: string): string | undefined {
  const dot = agent.lastIndexOf(".");
  return dot < 0 ? undefined : agent.slice(0, dot);
}

interface AncestorOptions {
  of: string;
}

/** True when `agent` is a dotted ancestor of `options.of`: `a` holds `a.b`, but not `ab`. */
export function isAncestorAgent(agent: string, options: AncestorOptions): boolean {
  return options.of.startsWith(agent + ".");
}

/** The agents in the list that hold at least one other agent in the list. */
export function containersOf(agents: string[]): Set<string> {
  const containers = new Set<string>();
  for (const agent of agents) {
    for (const other of agents) {
      if (isAncestorAgent(agent, { of: other })) containers.add(agent);
    }
  }
  return containers;
}

/** Name-tree findings per agent, in input order: an empty part, too many levels, or a parent with no scope file. */
export function nameFindings(agents: string[]): Finding[] {
  const findings: Finding[] = [];
  for (const agent of agents) {
    const parts = agent.split(".");
    if (parts.some((part) => part === "")) {
      findings.push({ level: "ERROR", agents: [agent], message: `${agent} has an empty name part` });
      continue;
    }
    if (parts.length > MAX_LEVELS) {
      findings.push({ level: "ERROR", agents: [agent], message: `${agent} nests ${parts.length} levels; at most ${MAX_LEVELS}` });
    }
    const parent = parentOf(agent);
    if (parent !== undefined && !agents.includes(parent)) {
      findings.push({ level: "ERROR", agents: [agent, parent], message: `${agent}'s parent ${parent} has no scope file` });
    }
  }
  return findings;
}
