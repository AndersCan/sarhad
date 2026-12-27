// The markdown an orchestrator is handed: whom it leads, what they may change and how to judge the result.
import type { Orchestrator } from "./plan.ts";

/** One agent directly under an orchestrator, as its brief lists it. */
export interface Member {
  agent: string;
  /** Its chunk's tokens; for an orchestrator, the sum over the chunks below it. */
  tokens: number;
  /** How many chunks are below it, when it is itself an orchestrator. */
  leads?: number;
  /** The entities to write per file, in order; a file whose unit names no entity has an empty list. */
  work: { file: string; entities: string[] }[];
}

export interface BriefOptions {
  members: Member[];
  /** The orchestrator's own scope as .scopes YAML text, ending in a newline. */
  scope: string;
}

/** The markdown brief an orchestrator is handed: its header, rules, scope and the agents it leads, ending in one newline. */
export function renderBrief(orchestrator: Orchestrator, options: BriefOptions): string {
  const { members, scope } = options;
  let total = 0;
  const lines: string[] = [];
  for (const member of members) {
    total += member.tokens;
    lines.push(renderBriefMember(member));
  }
  const heading = `# Orchestrator ${orchestrator.agent}, ${members.length} agents, ~${total} tokens`;
  const sarhad = `In sarhad check, your part is the line named ${orchestrator.agent}; the verdict below it is for the whole tree.`;
  const fenced = ["Scope:", "", "```yaml", scope.trimEnd(), "```"].join("\n");
  const agents = ["## Agents", "", ...lines].join("\n");
  const blocks = [heading, LEAD, sarhad, fenced, agents].join("\n\n");
  return `${blocks}\n`;
}

function renderBriefMember(member: Member): string {
  const leads = member.leads === undefined ? "" : `, leads ${member.leads} chunks`;
  const works: string[] = [];
  for (const fileWork of member.work) works.push(renderBriefWork(fileWork));
  const work = works.join("; ");
  return `- ${member.agent}.md, ~${member.tokens} tokens${leads}: ${work}`;
}

function renderBriefWork(fileWork: Member["work"][number]): string {
  if (fileWork.entities.length === 0) return fileWork.file;
  const names = fileWork.entities.join(", ");
  return `${fileWork.file} (${names})`;
}

/** What every orchestrator is told, whatever its place in the tree. */
export const LEAD = "Hand each agent below its own file and nothing else; an agent that leads others gets its file the same way. Write no code yourself. After each batch run sarhad check on the repository, and send each finding in your part to the agent whose scope holds the file.";
