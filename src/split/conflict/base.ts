// The merge base of each conflict block, recovered from git's own re-creation of the conflict with its base.
import { fenceFor } from "../pack.ts";
import { type ConflictRegion, conflictRegions } from "../patch.ts";

/** A block line range in the working file, 1-based, inclusive: the `<<<<<<<` line to the `>>>>>>>` line. */
export interface LineSpan {
  start: number;
  end: number;
}

/**
 * What a chunk shows as a block's base. shown: the base's lines (none when the base had no lines there), and the
 * other blocks of the file that show the same base. inline: the block already holds its base (`|||||||`). added: no
 * base, both sides added the file. unknown: why it is not shown. dropped: left out to fit the budget.
 */
export type BlockBase =
  | { kind: "shown"; lines: string[]; alsoCovers: LineSpan[] }
  | { kind: "inline" }
  | { kind: "added" }
  | { kind: "unknown"; why: string }
  | { kind: "dropped" };

export interface BlockBasesInput {
  /** The working-tree file, conflict markers and all. */
  working: string;
  workingMarkerSize: number;
  /** The same conflict as git's merge re-creates it in zdiff3 style: every block has a `|||||||` base section. */
  rendered: string;
  renderedMarkerSize: number;
}

/**
 * One entry per block of `working`, in order: the base it shows, matched to `rendered` by shared ours and theirs
 * lines. Malformed or mismatched input gives `unknown`; never `added` or `dropped`, which the caller decides.
 */
export function blockBases(input: BlockBasesInput): BlockBase[] {
  const work = readBlocks(input.working, { size: input.workingMarkerSize });
  const rendered = readBlocks(input.rendered, { size: input.renderedMarkerSize });
  const result: (BlockBase | undefined)[] = work.blocks.map((block) => {
    if (block.base !== undefined) return { kind: "inline" };
    if (!block.closed) return { kind: "unknown", why: "its closing marker is missing" };
    return undefined;
  });
  function markAllUndecided(why: string): BlockBase[] {
    for (const [index, entry] of result.entries()) {
      if (entry === undefined) result[index] = { kind: "unknown", why };
    }
    return result.map(decideBase);
  }

  if (rendered.blocks.some((block) => block.base === undefined || block.middle === undefined || !block.closed)) {
    return markAllUndecided("git's re-created conflict has no base section");
  }

  const ours = viewOf(work, { side: "ours" });
  const theirs = viewOf(work, { side: "theirs" });
  const renderedOurs = viewOf(rendered, { side: "ours" });
  const renderedTheirs = viewOf(rendered, { side: "theirs" });
  if (
    !sameLines(ours.lines, { other: renderedOurs.lines }) ||
    !sameLines(theirs.lines, { other: renderedTheirs.lines })
  ) {
    return markAllUndecided("the file no longer matches the conflict git wrote");
  }

  const live = work.blocks.flatMap((_, index) => (result[index] === undefined ? [index] : []));
  // claims[renderedIndex]: the undecided working blocks that rendered block renderedIndex belongs to.
  const claims = rendered.blocks.map((_, renderedIndex) =>
    live.filter(
      (index) =>
        overlaps(ours.ranges[index], renderedOurs.ranges[renderedIndex]) ||
        overlaps(theirs.ranges[index], renderedTheirs.ranges[renderedIndex]),
    ),
  );
  const parent = work.blocks.map((_, index) => index);
  function root(blockIndex: number): number {
    return parent[blockIndex] === blockIndex ? blockIndex : root(parent[blockIndex]);
  }
  for (const members of claims) {
    const [head, ...rest] = members;
    if (head === undefined) continue;
    for (const member of rest) parent[root(member)] = root(head);
  }

  const linked = new Set(claims.flat());
  for (const index of live) {
    if (!linked.has(index)) result[index] = { kind: "unknown", why: "git's re-created conflict has no block here" };
  }
  const linkedLive = live.filter((index) => linked.has(index));
  const groups = new Map<number, { blocks: number[]; rendered: number[] }>();
  for (const index of linkedLive) {
    const group = groups.get(root(index)) ?? { blocks: [], rendered: [] };
    group.blocks.push(index);
    groups.set(root(index), group);
  }
  for (const [renderedIndex, members] of claims.entries()) {
    const [head] = members;
    if (head !== undefined) groups.get(root(head))?.rendered.push(renderedIndex);
  }

  const renderedBase = viewOf(rendered, { side: "base" });
  for (const group of groups.values()) {
    const first = group.rendered[0];
    const last = group.rendered[group.rendered.length - 1];
    const lines = renderedBase.lines.slice(renderedBase.ranges[first].start, renderedBase.ranges[last].end);
    for (const index of group.blocks) {
      const others = group.blocks.filter((other) => other !== index);
      const alsoCovers = others.map((other) => span(work.blocks[other].region));
      result[index] = { kind: "shown", lines, alsoCovers };
    }
  }
  return result.map(decideBase);
}

/** The markdown a chunk shows for a block's base, no trailing newline; names the blocks sharing that base. */
export function baseMarkdown(base: BlockBase): string {
  switch (base.kind) {
    case "inline":
      return "Base: in the block, between `|||||||` and `=======`.";
    case "added":
      return "Base: none; both sides added this file.";
    case "unknown":
      return `Base: not shown; ${base.why}.`;
    case "dropped":
      return "Base: left out; the block and its base together are over --max-tokens.";
    case "shown": {
      const label = base.alsoCovers.length === 0 ? "Base" : sharedLabel(base.alsoCovers);
      if (base.lines.length === 0) return `${label}: empty; both sides added these lines.`;
      const text = base.lines.join("\n");
      const fence = fenceFor(text);
      return [`${label}:`, "", fence, text, fence].join("\n");
    }
    default:
      return isNever(base);
  }
}

/** A block base left undecided is reported as unknown rather than thrown; blockBases decides every block. */
function decideBase(entry: BlockBase | undefined): BlockBase {
  return entry ?? { kind: "unknown", why: "no base was decided for this block" };
}

function isNever(value: never): never {
  throw new Error(`unhandled case: ${JSON.stringify(value)}`);
}

/** One block as the parser reads it: 0-based line indexes; `close` is lines.length when the block is open. */
interface Block {
  region: ConflictRegion;
  open: number;
  base?: number;
  middle?: number;
  close: number;
  closed: boolean;
}

interface ParsedText {
  lines: string[];
  blocks: Block[];
}

interface Range {
  start: number;
  end: number;
}

interface IsMarkerOptions {
  char: string;
  size: number;
}

function isMarker(line: string, options: IsMarkerOptions): boolean {
  const { char, size } = options;
  return new RegExp(`^\\${char}{${size}}(?:[ \\t\\r]|$)`).test(line);
}

interface FirstMarkerOptions {
  from: number;
  end: number;
  char: string;
  size: number;
}

function firstMarker(lines: string[], options: FirstMarkerOptions): number | undefined {
  const { from, end } = options;
  const searched = lines.slice(from, end);
  const index = searched.findIndex((line) => isMarker(line, options));
  return index < 0 ? undefined : from + index;
}

interface ReadBlocksOptions {
  size: number;
}

function readBlocks(text: string, options: ReadBlocksOptions): ParsedText {
  const { size } = options;
  const lines = text.split("\n");
  const blocks = conflictRegions(text, { markerSize: size }).map((region): Block => {
    const open = region.start - 1;
    const closed = isMarker(lines[region.end - 1] ?? "", { char: ">", size });
    const close = closed ? region.end - 1 : lines.length;
    const base = firstMarker(lines, { from: open + 1, end: close, char: "|", size });
    const middle = firstMarker(lines, { from: (base ?? open) + 1, end: close, char: "=", size });
    return { region, open, base, middle, close, closed };
  });
  return { lines, blocks };
}

interface SideBoundsOptions {
  side: "ours" | "theirs" | "base";
}

/** The bounds, as [from, end) line indexes, of one side of a block. */
function sideBounds(block: Block, options: SideBoundsOptions): [number, number] {
  const { side } = options;
  switch (side) {
    case "ours":
      return [block.open + 1, block.base ?? block.middle ?? block.close];
    case "theirs":
      return block.middle === undefined ? [block.close, block.close] : [block.middle + 1, block.close];
    case "base":
      if (block.base === undefined) return [block.open + 1, block.open + 1];
      return [block.base + 1, block.middle ?? block.close];
    default:
      return isNever(side);
  }
}

interface ViewOfOptions {
  side: "ours" | "theirs" | "base";
}

/** The text with every block replaced by one of its sides; ranges[i] is where block i's side sits in the view. */
function viewOf(parsed: ParsedText, options: ViewOfOptions): { lines: string[]; ranges: Range[] } {
  const lines: string[] = [];
  const ranges: Range[] = [];
  let cursor = 0;
  for (const block of parsed.blocks) {
    lines.push(...parsed.lines.slice(cursor, block.open));
    const [from, end] = sideBounds(block, options);
    const start = lines.length;
    lines.push(...parsed.lines.slice(from, end));
    ranges.push({ start, end: lines.length });
    cursor = block.closed ? block.close + 1 : parsed.lines.length;
  }
  lines.push(...parsed.lines.slice(cursor));
  return { lines, ranges };
}

interface SameLinesOptions {
  other: string[];
}

function sameLines(lines: string[], options: SameLinesOptions): boolean {
  const { other } = options;
  return lines.length === other.length && lines.every((line, index) => line === other[index]);
}

/** Half-open ranges share a line; an empty range shares none. */
function overlaps(a: Range, b: Range): boolean {
  return a.start < b.end && b.start < a.end;
}

function span(region: ConflictRegion): LineSpan {
  return { start: region.start, end: region.end };
}

function sharedLabel(covers: LineSpan[]): string {
  const spans = covers.map((cover) => `${cover.start}-${cover.end}`);
  const ranges = spans.join(", ");
  return covers.length === 1
    ? `Base, shared with the block at lines ${ranges}`
    : `Base, shared with the blocks at lines ${ranges}`;
}
