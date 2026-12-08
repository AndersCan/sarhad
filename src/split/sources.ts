// Where a split's units come from: a review's diff, a merge's conflicts, or the files an implementation touches.
import { type Change, diffChanges } from "../diff.ts";
import { type ConflictRegion, conflictRegions, type FilePatch, type Hunk, parsePatch } from "./patch.ts";
import { type Entity, extract, supported } from "../entities.ts";
import { existsSync, lstatSync, readFileSync } from "node:fs";
import { fileChanges, git, ignored, workingPatch } from "../git.ts";
import { type Row, type Unit, unitOf } from "./pack.ts";
import { type TierPolicy, tierOf } from "./tiers.ts";
import { join } from "node:path";

/** Lines shown around a conflict block, so the agent sees what it joins. */
const CONFLICT_CONTEXT = 3;

export interface Selection {
  patterns: RegExp[]; // --path globs; empty selects every file
}

function selected(file: string, selection: Selection): boolean {
  return selection.patterns.length === 0 || selection.patterns.some((pattern) => pattern.test(file));
}

function topOf(repo: string): string {
  return git(repo, ["rev-parse", "--show-toplevel"]);
}

/** `lines` of a text as rows, 1-based, inclusive; a final newline adds no empty row. */
function rowsOf(lines: string[], range: { start: number; end: number }): Row[] {
  const rows: Row[] = [];
  for (let line = range.start; line <= range.end; line++) rows.push({ text: lines[line - 1], line });
  return rows;
}

function linesOf(text: string): string[] {
  const lines = text.split("\n");
  if (lines.length > 1 && lines.at(-1) === "") lines.pop();
  return lines;
}

function uniqueNames(names: string[]): string[] {
  return [...new Set(names)];
}

/** Whether any of `lines` falls in `span`. */
interface HitsOptions {
  lines: number[];
}

function hits(span: { startLine: number; endLine: number } | undefined, options: HitsOptions): boolean {
  return span !== undefined && options.lines.some((line) => span.startLine <= line && line <= span.endLine);
}

/** The lines of an entity's declaration: its text up to the body, which `header` holds with whitespace collapsed. */
function headerSpan(entity: Entity): { startLine: number; endLine: number } {
  const wanted = entity.header.replace(/\s/g, "").length;
  let seen = 0;
  let end = 0;
  for (; seen < wanted; end += 1) if (!/\s/.test(entity.text[end])) seen += 1;
  return { startLine: entity.startLine, endLine: entity.startLine + entity.text.slice(0, end).split("\n").length - 1 };
}

/**
 * The change as one hunk sees it, by the lines the hunk removes and adds (context lines change nothing):
 * undefined when it changes none of the entity's lines, and a changed declaration only when it changes a line of that.
 */
function seenBy(change: Change, hunk: Hunk): Change | undefined {
  if (!hits(change.after, { lines: hunk.added }) && !hits(change.before, { lines: hunk.removed })) return undefined;
  if (!change.headerChanged) return change;
  const header = hits(change.after && headerSpan(change.after), { lines: hunk.added }) || hits(change.before && headerSpan(change.before), { lines: hunk.removed });
  return header ? change : { ...change, headerChanged: false };
}

export interface ReviewOptions extends Selection {
  base: string;
  policy: TierPolicy;
}

/** One unit per diff hunk from base to the working tree, named by the entities it touches and given a tier. */
export async function reviewUnits(repo: string, options: ReviewOptions): Promise<Unit[]> {
  const patches = parsePatch(workingPatch(repo, options.base)).filter((patch) => !ignored(patch.file) && selected(patch.file, options));
  const changes = await diffChanges(fileChanges(repo, options.base));
  const units: Unit[] = [];
  for (const patch of patches) {
    const ofFile = changes.filter((change) => change.file === patch.file);
    const movedAway = changes.filter((change) => change.oldFile === patch.file && change.file !== patch.file);
    if (patch.binary || patch.hunks.length === 0) {
      const what = noHunkNote(patch);
      const rows = [{ text: what }];
      const tiered = tierOf({ file: patch.file, changes: ofFile }, options);
      units.push(unitOf({ file: patch.file, rows, entities: entityNames(ofFile), ...tiered }));
      continue;
    }
    for (const hunk of patch.hunks) {
      const here: Change[] = [];
      for (const change of ofFile) {
        const seen = seenBy(change, hunk);
        if (seen) here.push(seen);
      }
      const touched = [...here];
      // An entity moved to another file left from this one: its removal here is named by its old path.
      for (const change of movedAway) if (hits(change.before, { lines: hunk.removed })) touched.push({ ...change, path: change.oldPath ?? change.path });
      const tiered = tierOf({ file: patch.file, changes: touched }, options);
      // Moved-away entities stay in the new file too, so only their removal from this one counts.
      const removedHere = touched.filter((change) => !change.after || change.file !== patch.file);
      units.push(unitOf({ file: patch.file, rows: hunk.rows, entities: entityNames(touched), spans: spansOf(here), removedRows: removedRowsOf(removedHere, hunk), ...tiered }));
    }
  }
  return units;
}

/** What changed in a file whose diff has no hunks. */
function noHunkNote(patch: FilePatch): string {
  if (patch.binary) return "binary file changed";
  if (patch.status === "added") return "new empty file";
  if (patch.status === "deleted") return "empty file deleted";
  if (patch.oldFile) return `renamed from ${patch.oldFile}, content unchanged`;
  return "mode changed";
}

/** Where each changed entity sits in the new file; a deleted one has no place there. */
function spansOf(changes: Change[]): Record<string, { start: number; end: number }> {
  const spans: Record<string, { start: number; end: number }> = {};
  for (const change of changes) if (change.after) spans[change.path] = { start: change.after.startLine, end: change.after.endLine };
  return spans;
}

/**
 * Where each entity the hunk removes from this file sits among the hunk's rows: the first and last index of the rows whose
 * old-file line lies in its old span. Added rows and the hunk header have no old line.
 */
function removedRowsOf(changes: Change[], hunk: Hunk): Record<string, { start: number; end: number }> {
  const oldLines: (number | undefined)[] = [];
  let oldLine = hunk.oldStart;
  for (const row of hunk.rows) {
    const kind = row.text[0];
    if (kind === " " || kind === "-") {
      oldLines.push(oldLine);
      oldLine += 1;
    } else oldLines.push(undefined);
  }
  const removed: Record<string, { start: number; end: number }> = {};
  for (const change of changes) {
    if (!change.before) continue;
    for (const [index, line] of oldLines.entries()) {
      const outside = line === undefined || line < change.before.startLine || line > change.before.endLine;
      if (outside) continue;
      const range = removed[change.path] ?? { start: index, end: index };
      removed[change.path] = { start: range.start, end: index };
    }
  }
  return removed;
}

function entityNames(changes: Change[]): string[] {
  return uniqueNames(changes.filter((change) => change.path !== "<file>").map((change) => change.path));
}

/** Paths git holds as unmerged, from the repo root. */
function unmergedFiles(repo: string): string[] {
  const entries = git(repo, ["ls-files", "-u", "-z", "--full-name", "--", ":/"]).split("\0").filter(Boolean);
  return uniqueNames(entries.map((entry) => entry.slice(entry.indexOf("\t") + 1)));
}

/** Each file's `conflict-marker-size` attribute, the length git gives its conflict markers; a file left out has the default. */
interface MarkerSizesOptions {
  files: string[];
}

function markerSizes(top: string, options: MarkerSizesOptions): Map<string, number> {
  const { files } = options;
  const sizes = new Map<string, number>();
  if (files.length === 0) return sizes;
  const paths = files.join("\0");
  const fields = git(top, ["check-attr", "-z", "--stdin", "conflict-marker-size"], { input: `${paths}\0` }).split("\0");
  for (let index = 0; index + 2 < fields.length; index += 3) {
    const size = Number.parseInt(fields[index + 2], 10);
    // Like git, a value that is not a positive number (`unspecified`, `set`, `0`) keeps the default.
    if (size > 0) sizes.set(fields[index], size);
  }
  return sizes;
}

/** The text with the marker lines of its conflict blocks emptied, so both sides parse and every line keeps its number. */
interface WithoutMarkersOptions {
  regions: ConflictRegion[];
}

function withoutMarkers(text: string, options: WithoutMarkersOptions): string {
  const lines = text.split("\n");
  for (const region of options.regions) for (const marker of region.markers) lines[marker - 1] = "";
  return lines.join("\n");
}

/** One unit per conflict block in each unmerged file, with a few lines around it; a file with no markers is one note. */
export async function conflictUnits(repo: string, options: Selection): Promise<Unit[]> {
  const top = topOf(repo);
  const files = unmergedFiles(repo).filter((path) => selected(path, options));
  const sizes = markerSizes(top, { files });
  const perFile = await Promise.all(files.map((file) => fileConflictUnits(top, { file, markerSize: sizes.get(file) })));
  return perFile.flat();
}

interface FileConflictUnitsOptions {
  file: string;
  markerSize: number | undefined;
}

async function fileConflictUnits(top: string, options: FileConflictUnitsOptions): Promise<Unit[]> {
  const { file, markerSize } = options;
  const absolute = join(top, file);
  if (!existsSync(absolute)) return [noteUnit(file, "deleted in the working tree on one side: keep it (git add) or remove it (git rm)")];
  const text = readFileSync(absolute, "utf8");
  const regions = conflictRegions(text, { markerSize });
  if (regions.length === 0) return [noteUnit(file, "unmerged, no conflict markers: a delete/modify, mode or binary conflict")];
  const lines = linesOf(text);
  const tops = ((await extract(file, withoutMarkers(text, { regions }))) ?? []).filter((entity) => entity.parent === null && entity.path !== "<top-level>");
  return regions.map((region) => {
    const range = { start: Math.max(1, region.start - CONFLICT_CONTEXT), end: Math.min(lines.length, region.end + CONFLICT_CONTEXT) };
    const rows = rowsOf(lines, range);
    const names = tops.filter((entity) => entity.startLine <= region.end && region.start <= entity.endLine)
      // Both sides of a block parse as definitions, so `b` shows twice (`b`, `b#2`): name it once.
      .map((entity) => entity.path.replace(/#\d+$/, ""));
    return unitOf({ file, rows, entities: uniqueNames(names) });
  });
}

function noteUnit(file: string, note: string): Unit {
  return unitOf({ file, rows: [{ text: note }], entities: [] });
}

/**
 * Tracked and untracked, not ignored, files (with no --path, only those in a language sarhad parses), each tiled into one unit per top-level
 * entity: the lines before an entity (imports, comments) go with it, the lines after the last one with the last.
 */
export async function implementUnits(repo: string, options: Selection): Promise<Unit[]> {
  const top = topOf(repo);
  const listed = git(repo, ["ls-files", "-z", "--full-name", "--cached", "--others", "--exclude-standard", "--", ":/"]);
  const tracked = uniqueNames(listed.split("\0").filter(Boolean)).sort();
  const files = tracked.filter((file) => !ignored(file) && (options.patterns.length > 0 ? selected(file, options) : supported.some((extension) => file.endsWith(extension))));
  const units: Unit[] = [];
  for (const file of files) {
    const absolute = join(top, file);
    // Only regular files: a submodule or a link to a folder cannot be read, and a link to a file would show its code twice.
    if (!lstatSync(absolute, { throwIfNoEntry: false })?.isFile()) continue;
    const text = readFileSync(absolute, "utf8");
    if (text.includes("\0")) continue;
    units.push(...(await fileUnits(file, text)));
  }
  return units;
}

async function fileUnits(file: string, text: string): Promise<Unit[]> {
  const lines = linesOf(text);
  if (text === "") return [];
  const tops = ((await extract(file, text)) ?? [])
    .filter((entity) => entity.parent === null && entity.path !== "<top-level>")
    .sort((left, right) => left.startLine - right.startLine);
  if (tops.length === 0) {
    const rows = rowsOf(lines, { start: 1, end: lines.length });
    return [unitOf({ file, rows, entities: [] })];
  }
  // `at` holds each entity's own lines, so a part of the unit holding only the lines before it does not name it.
  const spans: { start: number; end: number; names: string[]; at: Record<string, { start: number; end: number }> }[] = [];
  for (const entity of tops) {
    const previous = spans.at(-1);
    const at = { start: entity.startLine, end: entity.endLine };
    // An entity that starts on the previous unit's last line (`} export function second() {`) shares its unit.
    if (previous && entity.startLine <= previous.end) {
      previous.names.push(entity.path);
      previous.at[entity.path] = at;
      previous.end = Math.max(previous.end, entity.endLine);
    } else spans.push({ start: previous ? previous.end + 1 : 1, end: entity.endLine, names: [entity.path], at: { [entity.path]: at } });
  }
  spans[spans.length - 1].end = lines.length;
  return spans.map((span) => {
    const rows = rowsOf(lines, span);
    return unitOf({ file, rows, entities: span.names, spans: span.at });
  });
}
