// What resolving a file's conflicts does to its top-level statements, as `check` will see it.
import { claims, type Scope, TOP_LEVEL } from "../../scopes.ts";
import type { ConflictRegion } from "../patch.ts";
import { diffChanges } from "../../diff.ts";
import { extract } from "../../entities.ts";

export interface ConflictTopLevelOptions {
  /** The working-tree file, conflict markers and all. */
  text: string;
  regions: ConflictRegion[];
  /** What the file's chunks may change without naming its top-level statements. */
  rule: { edit: string[]; add: boolean };
}

export interface ConflictTopLevel {
  /** The lines inside the blocks that hold top-level statement code, imports left out, on either side or in a shown base. */
  statementLines: Set<number>;
  /** Whether `check` counts taking either side as a change to existing statements: a marker line can read as one. */
  isEdited: boolean;
}

interface Section {
  /** First line after the marker that opens it, 1-based. */
  start: number;
  /** The line of the marker that closes it. */
  end: number;
}

/** A block's upper side, lower side and, in diff3 style, base; undefined when a marker is missing. */
interface Sections {
  upper: Section;
  lower: Section;
  base: Section | undefined;
}

function sectionsOf(region: ConflictRegion): Sections | undefined {
  const { markers, end } = region;
  const [opening, second, third] = markers;
  const middle = markers.at(-2);
  const isClosed = markers.at(-1) === end;
  if (third === undefined || middle === undefined) return undefined;
  if (!isClosed) return undefined;
  const base = middle === second ? undefined : { start: second + 1, end: middle };
  return { upper: { start: opening + 1, end: second }, lower: { start: middle + 1, end }, base };
}

interface KeepingOptions {
  regions: ConflictRegion[];
  part: keyof Sections;
}

/** The file with only one part of each block kept; every other line of a block is emptied, so lines keep their numbers. */
function keeping(text: string, options: KeepingOptions): string {
  const lines = text.split("\n");
  for (const region of options.regions) {
    const sections = sectionsOf(region);
    const kept = sections === undefined ? { start: region.start, end: region.end + 1 } : sections[options.part];
    for (let line = region.start; line <= region.end; line++) {
      const isKept = kept !== undefined && line >= kept.start && line < kept.end && !region.markers.includes(line);
      if (!isKept) lines[line - 1] = "";
    }
  }
  return lines.join("\n");
}

/** The statement lines of each side, and whether `check` would refuse either side as the resolution under `rule`. */
export async function conflictTopLevel(file: string, options: ConflictTopLevelOptions): Promise<ConflictTopLevel> {
  const { text, regions, rule } = options;
  const upper = keeping(text, { regions, part: "upper" });
  const lower = keeping(text, { regions, part: "lower" });
  const base = keeping(text, { regions, part: "base" });
  const readings = await Promise.all([upper, lower, base].map((side) => extract(file, side)));
  const statementLines = new Set<number>();
  for (const entities of readings) {
    const lines = entities?.find((entity) => entity.parts !== undefined)?.parts?.statements.lines ?? [];
    for (const line of lines) if (regions.some((region) => line > region.start && line < region.end)) statementLines.add(line);
  }
  const append = rule.edit.length === 0 && !rule.add;
  const scope: Scope = { agent: "chunk", glob: file, re: /^/, rule: { ...rule, append, any: false } };
  const outcomes = await Promise.all([upper, lower].map((after) => diffChanges([{ file, before: text, after }])));
  let isEdited = false;
  for (const change of outcomes.flat()) {
    if (change.path === TOP_LEVEL && claims(change, [scope]).agents.length === 0) isEdited = true;
  }
  return { statementLines, isEdited };
}
