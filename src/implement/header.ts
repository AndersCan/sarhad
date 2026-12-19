// Where a declaration's signature and the comment above it sit in its file.
import type { Entity } from "../entities.ts";

/** The lines of an entity's declaration: its text up to the body, which `header` holds with whitespace collapsed. */
export function headerSpan(entity: Entity): { startLine: number; endLine: number } {
  const wanted = entity.header.replace(/\s/g, "").length;
  let seen = 0;
  let end = 0;
  for (; seen < wanted; end += 1) if (!/\s/.test(entity.text[end])) seen += 1;
  return { startLine: entity.startLine, endLine: entity.startLine + entity.text.slice(0, end).split("\n").length - 1 };
}

export interface CommentStartOptions {
  /** 1-based line the declaration starts on. */
  line: number;
  /** Last line that belongs to code before the declaration (see `floorOf`), or 0. */
  floor: number;
}

const COMMENT_START = /^(\/\/|\/\*|\*|#)/;

/** A `{@link X}` in a comment: group 1 is the first identifier, `X`. */
export const LINK_TAG = /\{@link(?:code|plain)?\s+([A-Za-z_$][\w$]*)/g;
const TOP_LEVEL = "<top-level>";

/**
 * The 1-based first line of the comment block directly above `options.line`, or `options.line` when there is none.
 * Lines numbered at or below `options.floor` are never taken, so a caller passes the last line of the code above.
 */
export function commentStart(lines: string[], options: CommentStartOptions): number {
  let top = options.line;
  let index = options.line - 1;
  while (index > options.floor) {
    const text = (lines[index - 1] ?? "").trim();
    if (text.endsWith("*/")) {
      const open = blockOpenAt(lines, { from: index, floor: options.floor });
      if (open === undefined) break;
      top = open;
      index = open - 1;
    } else if (COMMENT_START.test(text)) {
      top = index;
      index -= 1;
    } else {
      break;
    }
  }
  return top;
}

interface BlockOpenOptions {
  /** Line to start the search from, going upward. */
  from: number;
  /** Lines numbered at or below this are not searched. */
  floor: number;
}

/** The nearest line from `options.from` upward, above `options.floor`, that contains an opening block marker. */
function blockOpenAt(lines: string[], options: BlockOpenOptions): number | undefined {
  for (let line = options.from; line > options.floor; line -= 1) if ((lines[line - 1] ?? "").includes("/*")) return line;
  return undefined;
}

export interface FloorOptions {
  /** Every entity `extract` found in the file. */
  entities: Entity[];
}

/**
 * The last line before `startLine` that holds code outside the entities nested in a parent: 0 when there is none.
 * It is the largest `endLine` of an earlier top-level entity or a line of the file's top-level statements.
 */
export function floorOf(startLine: number, options: FloorOptions): number {
  let floor = 0;
  for (const entity of options.entities) {
    if (entity.parent !== null) continue;
    if (entity.path === TOP_LEVEL) {
      for (const line of entity.lines ?? []) if (line < startLine) floor = Math.max(floor, line);
    } else if (entity.endLine < startLine) {
      floor = Math.max(floor, entity.endLine);
    }
  }
  return floor;
}
