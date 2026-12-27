// `split implement --fanout`: groups a split's chunks under orchestrators, so no agent leads more than n others.

/** An agent that leads others: it holds no chunk of its own. */
export interface Orchestrator {
  /** Its agent name, which is its scope file's name: `impl-01`, or `impl-01.02` inside `impl-01`. */
  agent: string;
  /** The agents directly under it, in order: orchestrators, or the agents of single chunks. */
  children: string[];
  /** The ids of every chunk below it, at any depth, in order. */
  chunkIds: number[];
}

export interface Tree {
  /** Each before the ones inside it, siblings in order. Empty when the chunks need no orchestrator. */
  orchestrators: Orchestrator[];
  /** The agent name of each chunk, by chunk id. */
  agents: Map<number, string>;
}

export interface PlanTreeOptions {
  /** The most agents one orchestrator, or the lead at the top, has directly under it; at least 2. */
  fanout: number;
  /** The chunk file prefix: names at the top are `<prefix>-NN`. */
  prefix: string;
}

interface PlanTreeLevelOptions extends PlanTreeOptions {
  /** The agent that leads this group, or undefined at the top. */
  parent: string | undefined;
  /** Shared output: orchestrators are pushed here before the ones inside them. */
  orchestrators: Orchestrator[];
  /** Shared output: the agent of each single chunk. */
  agents: Map<number, string>;
}

interface PlanTreeSplitOptions {
  fanout: number;
}

/**
 * Groups `chunkIds`, in chunk order, under orchestrators so none has more than `fanout` agents directly under it.
 * Returns the orchestrators, each before those inside it, and each chunk's agent, named `<prefix>-NN` at the top and `<parent>.NN` below.
 */
export function planTree(chunkIds: number[], options: PlanTreeOptions): Tree {
  const orchestrators: Orchestrator[] = [];
  const agents = new Map<number, string>();
  planTreeLevel(chunkIds, { ...options, parent: undefined, orchestrators, agents });
  return { orchestrators, agents };
}

/** Names and plans the children of one group; returns their agent names in order. */
function planTreeLevel(ids: number[], options: PlanTreeLevelOptions): string[] {
  const groups = planTreeSplit(ids, { fanout: options.fanout });
  const width = Math.max(2, String(groups.length).length);
  return groups.map((group, index) => {
    const number = String(index + 1).padStart(width, "0");
    const name = options.parent === undefined ? `${options.prefix}-${number}` : `${options.parent}.${number}`;
    if (group.length === 1) {
      options.agents.set(group[0], name);
      return name;
    }
    const orchestrator: Orchestrator = { agent: name, children: [], chunkIds: group };
    options.orchestrators.push(orchestrator);
    orchestrator.children = planTreeLevel(group, { ...options, parent: name });
    return name;
  });
}

/** Cuts a group into runs of neighbouring ids; a group that fits `fanout` is cut into single ids. */
function planTreeSplit(ids: number[], options: PlanTreeSplitOptions): number[][] {
  const size = ids.length;
  if (size <= options.fanout) {
    return ids.map((id) => [id]);
  }
  // The largest power of fanout that is still short of the size: fanout ** (d - 1). The guard keeps a fanout below 2 from looping.
  let subtreeSize = 1;
  while (options.fanout > 1 && subtreeSize * options.fanout < size) {
    subtreeSize *= options.fanout;
  }
  const rest = size % subtreeSize;
  const count = (size - rest) / subtreeSize + (rest === 0 ? 0 : 1);
  const remainder = size % count;
  const base = (size - remainder) / count;
  const groups: number[][] = [];
  let start = 0;
  for (let index = 0; index < count; index++) {
    const length = index < remainder ? base + 1 : base;
    groups.push(ids.slice(start, start + length));
    start += length;
  }
  return groups;
}
