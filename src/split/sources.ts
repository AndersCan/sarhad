// Where a split's units come from: a review's diff, a merge's conflicts, or the files an implementation touches.
import { type Change, diffChanges } from "../diff.ts";
import { type ConflictRegion, conflictRegions, type FilePatch, type Hunk, parsePatch } from "./patch.ts";
import { type Entity, extract, supported } from "../entities.ts";
import { fileChanges, git, gitFields, ignored, workingPatch } from "../git.ts";
import { headerSpan } from "../implement/header.ts";
import { matchedUnits } from "../implement/match.ts";
import { lstatSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { type Row, type Unit, unitOf } from "./pack.ts";
import { policyTierOf, tierOf, type TierPolicy } from "./tiers.ts";
import { join } from "node:path";
import { tmpdir } from "node:os";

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

function hits(span: { startLine: number; endLine: number; lines?: number[] } | undefined, options: HitsOptions): boolean {
  if (span === undefined) return false;
  const { lines } = span;
  if (lines) return options.lines.some((line) => lines.includes(line));
  return options.lines.some((line) => span.startLine <= line && line <= span.endLine);
}

interface HoldingOptions {
  sign: string;
  text: string;
}

/** How many of `rows` start with `sign` and hold `text`. */
function countHolding(rows: Row[], options: HoldingOptions): number {
  let count = 0;
  for (const row of rows) if (row.text.startsWith(options.sign) && row.text.includes(options.text)) count++;
  return count;
}

/**
 * The change as one hunk sees it, by the lines the hunk removes and adds (context lines change nothing):
 * undefined when it changes none of the entity's lines, and a changed declaration only when it changes a line of that.
 */
function seenBy(change: Change, hunk: Hunk): Change | undefined {
  if (!hits(change.after, { lines: hunk.added }) && !hits(change.before, { lines: hunk.removed })) return undefined;
  /**
   * A suppression counts for the hunk only when its added rows outnumber its removed rows, matched by the comment's first line.
   * Removed rows count only from this entity's old lines, so a sibling dropping the same comment does not cancel it.
   */
  const ownRemoved: Row[] = [];
  let removedIndex = 0;
  for (const row of hunk.rows) {
    if (!row.text.startsWith("-")) continue;
    if (hits(change.before, { lines: [hunk.removed[removedIndex]] })) ownRemoved.push(row);
    removedIndex++;
  }
  const newSuppressions: string[] = [];
  for (const comment of change.newSuppressions) {
    const firstLine = comment.split("\n")[0].trim();
    const added = countHolding(hunk.rows, { sign: "+", text: firstLine });
    const removed = countHolding(ownRemoved, { sign: "-", text: firstLine });
    if (added > removed) newSuppressions.push(comment);
  }
  if (!change.headerChanged) return { ...change, newSuppressions };
  const header = hits(change.after && headerSpan(change.after), { lines: hunk.added }) || hits(change.before && headerSpan(change.before), { lines: hunk.removed });
  return { ...change, headerChanged: header, newSuppressions };
}

export interface ReviewOptions extends Selection {
  base: string;
  policy: TierPolicy;
}

/** One unit per diff hunk from base to the working tree, named by the entities it touches and given a tier. */
export async function reviewUnits(repo: string, options: ReviewOptions): Promise<Unit[]> {
  // The whole repository, even when `repo` is a subdirectory: staging from a subdirectory leaves out every change outside it.
  const top = topOf(repo);
  const patches = parsePatch(workingPatch(top, options.base)).filter((patch) => !ignored(patch.file) && selected(patch.file, options));
  const changes = await diffChanges(fileChanges(top, options.base));
  const units: Unit[] = [];
  for (const patch of patches) {
    const ofFile = changes.filter((change) => change.file === patch.file);
    const movedAway = changes.filter((change) => change.oldFile === patch.file && change.file !== patch.file);
    if (patch.binary || patch.hunks.length === 0) {
      const what = noHunkNote(patch);
      const rows = [{ text: what }];
      /** No code to read: the policy names the path; else what left or changed here (an exported entity deleted or moved away by turning binary) decides; else low with its note. Entities moved in here remove nothing, so they do not count. */
      const left = [...ofFile, ...movedAway].filter((change) => change.path !== "<file>" && change.type !== "cosmetic" && !(change.file === patch.file && change.type === "moved"));
      const tiered = policyTierOf(patch.file, options) ?? (left.length > 0 ? tierOf({ file: patch.file, changes: left }, options) : { tier: "low" as const, why: what });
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

/** An unmerged path and the stages git lists for it: 1 the base, 2 ours, 3 theirs. */
interface UnmergedFile {
  path: string;
  stages: number[];
}

/** Paths git holds as unmerged, from the repo root. */
function unmergedFiles(repo: string): UnmergedFile[] {
  const entries = git(repo, ["ls-files", "-u", "-z", "--full-name", "--", ":/"]).split("\0").filter(Boolean);
  const stages = new Map<string, number[]>();
  for (const entry of entries) {
    // Each entry is `<mode> <sha> <stage>\t<path>`.
    const tab = entry.indexOf("\t");
    const path = entry.slice(tab + 1);
    const stage = Number(entry.slice(0, tab).split(" ")[2]);
    stages.set(path, [...(stages.get(path) ?? []), stage]);
  }
  return [...stages].map(([path, found]) => ({ path, stages: found }));
}

/**
 * Each file's `conflict-marker-size` attribute, the length git gives its conflict markers; a file left out has the default.
 * `source` names the tree to read it from, and the working tree when it is left out. The tree is read into a scratch index
 * rather than passed as `check-attr --source`, which git before 2.40 does not have.
 */
interface MarkerSizesOptions {
  files: string[];
  source?: string;
}

function markerSizes(top: string, options: MarkerSizesOptions): Map<string, number> {
  const { files, source } = options;
  const sizes = new Map<string, number>();
  if (files.length === 0) return sizes;
  const paths = files.join("\0");
  const fields = source === undefined
    ? gitFields(top, { args: ["check-attr", "-z", "--stdin", "conflict-marker-size"], input: `${paths}\0` })
    : treeMarkerFields(top, { paths, source });
  for (let index = 0; index + 2 < fields.length; index += 3) {
    const size = Number.parseInt(fields[index + 2], 10);
    // Like git, a value that is not a positive number (`unspecified`, `set`, `0`) keeps the default.
    if (size > 0) sizes.set(fields[index], size);
  }
  return sizes;
}

/** `check-attr -z` fields for `paths` (NUL-joined) as the tree `source` sets them, read through a scratch index. */
interface TreeMarkerFieldsOptions {
  paths: string;
  source: string;
  scratch?: ScratchDir;
}

/** Makes and removes the folder that holds the scratch index. */
interface ScratchDir {
  make: () => string;
  remove: (dir: string) => void;
}

const unsafeScratchDir: ScratchDir = {
  make: () => mkdtempSync(join(tmpdir(), "sarhad-attr-")),
  remove: (dir) => rmSync(dir, { recursive: true, force: true }),
};

function treeMarkerFields(top: string, options: TreeMarkerFieldsOptions): string[] {
  const scratch = options.scratch ?? unsafeScratchDir;
  const dir = scratch.make();
  try {
    const env = { ...process.env, GIT_INDEX_FILE: join(dir, "index") };
    git(top, ["read-tree", options.source], { env });
    return gitFields(top, { args: ["check-attr", "--cached", "-z", "--stdin", "conflict-marker-size"], env, input: `${options.paths}\0` });
  } finally {
    scratch.remove(dir);
  }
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
  const unmerged = unmergedFiles(repo).filter((entry) => selected(entry.path, options));
  const paths = unmerged.map((entry) => entry.path);
  // Git writes the markers with the attribute HEAD had; the working tree's size is the fallback for a .gitattributes HEAD does not have.
  const headSizes = markerSizes(top, { files: paths, source: "HEAD" });
  const sizes = markerSizes(top, { files: paths });
  const perFile = await Promise.all(unmerged.map((entry) => fileConflictUnits(top, { file: entry.path, stages: entry.stages, headMarkerSize: headSizes.get(entry.path), markerSize: sizes.get(entry.path) })));
  return perFile.flat();
}

/**
 * The note for a path that git lists at one stage only: both sides renamed it (base only), or one side added its new name (ours or theirs only).
 * Any other stage set is undefined, and the working tree decides.
 */
function stageNote(stages: number[]): string | undefined {
  if (stages.length !== 1) return undefined;
  const [only] = stages;
  switch (only) {
    case 1: return "deleted on both sides (each side renamed it): remove it (git rm) once the new names are resolved";
    case 2:
    case 3: return "added on one side only (a rename on that side): keep it (git add) or remove it (git rm)";
    default: return undefined;
  }
}

interface FileConflictUnitsOptions {
  file: string;
  stages: number[];
  headMarkerSize: number | undefined;
  markerSize: number | undefined;
}

async function fileConflictUnits(top: string, options: FileConflictUnitsOptions): Promise<Unit[]> {
  const { file, stages, headMarkerSize, markerSize } = options;
  const absolute = join(top, file);
  const stat = lstatSync(absolute, { throwIfNoEntry: false });
  if (!stat) return [noteUnit(file, stageNote(stages) ?? "deleted in the working tree on one side: keep it (git add) or remove it (git rm)")];
  // A link is not read through: a link to a file would repeat that file's markers, and a link to a folder or a submodule cannot be read.
  if (!stat.isFile()) return [noteUnit(file, stageNote(stages) ?? "unmerged symlink or submodule, no conflict markers: keep one side's target, then git add")];
  const text = readFileSync(absolute, "utf8");
  // Git makes the markers one character longer for a conflict inside a rename, so a file with none at the usual size gets one more try.
  const sizesToTry = [headMarkerSize, markerSize, (headMarkerSize ?? markerSize ?? 7) + 1];
  const regions = sizesToTry.map((size) => conflictRegions(text, { markerSize: size })).find((found) => found.length > 0) ?? [];
  if (regions.length === 0) return [noteUnit(file, stageNote(stages) ?? "unmerged, no conflict markers: a delete/modify, mode or binary conflict")];
  const lines = linesOf(text);
  const tops = ((await extract(file, withoutMarkers(text, { regions }))) ?? []).filter((entity) => entity.parent === null && entity.path !== "<top-level>");
  return regions.map((region, index) => {
    // The context stops at the neighbouring blocks: a block one line away from the next would otherwise show its markers.
    const previousEnd = regions[index - 1]?.end ?? 0;
    const nextStart = regions[index + 1]?.start ?? lines.length + 1;
    const range = {
      start: Math.max(1, region.start - CONFLICT_CONTEXT, previousEnd + 1),
      end: Math.min(lines.length, region.end + CONFLICT_CONTEXT, nextStart - 1),
    };
    const rows = rowsOf(lines, range);
    // Both sides of a block parse as definitions, so `b` shows twice (`b`, `b#2`): name it once, over the lines of both.
    const spans = new Map<string, { start: number; end: number }>();
    for (const found of tops.filter((entity) => entity.startLine <= region.end && region.start <= entity.endLine)) {
      const name = found.path.replace(/#\d+$/, "");
      const previous = spans.get(name) ?? { start: found.startLine, end: found.endLine };
      spans.set(name, { start: Math.min(previous.start, found.startLine), end: Math.max(previous.end, found.endLine) });
    }
    return unitOf({ file, rows, entities: [...spans.keys()], spans: Object.fromEntries(spans) });
  });
}

function noteUnit(file: string, note: string): Unit {
  return unitOf({ file, rows: [{ text: note }], entities: [] });
}

interface ImplementSelection extends Selection {
  /** --match: only top-level entities whose text matches one of these are units. */
  match?: RegExp[];
}

/** An implement split's units, and what the reader should know about them. */
export interface ImplementFound {
  units: Unit[];
  warnings: string[];
}

/**
 * Tracked and untracked, not ignored, files (with no --path, only those in a language sarhad parses), each tiled into one unit per top-level
 * entity: the lines before an entity (imports, comments) go with it, the lines after the last one with the last.
 * With --match, only the matching entities are units (implement/match.ts), and a file with units that is not as HEAD
 * has it is warned about: `check` would see its other entities as new code, outside every edit list.
 */
export async function implementUnits(repo: string, options: ImplementSelection): Promise<ImplementFound> {
  const top = topOf(repo);
  const listed = gitFields(repo, { args: ["ls-files", "-z", "--full-name", "--cached", "--others", "--exclude-standard", "--", ":/"], input: "" });
  const tracked = uniqueNames(listed.filter(Boolean)).sort();
  const files = tracked.filter((file) => !ignored(file) && (options.patterns.length > 0 ? selected(file, options) : supported.some((extension) => file.endsWith(extension))));
  const changes = fileChanges(repo, "HEAD");
  const renamedFrom = new Map(changes.flatMap((change) => (change.oldFile ? [[change.file, change.oldFile] as const] : [])));
  const texts: { file: string; text: string }[] = [];
  for (const file of files) {
    const absolute = join(top, file);
    // Only regular files: a submodule or a link to a folder cannot be read, and a link to a file would show its code twice.
    if (!lstatSync(absolute, { throwIfNoEntry: false })?.isFile()) continue;
    const text = readFileSync(absolute, "utf8");
    if (!text.includes("\0")) texts.push({ file, text });
  }
  const { match } = options;
  if (!match) {
    const tiled = await Promise.all(texts.map(({ file, text }) => fileUnits(file, text)));
    const units = tiled.flatMap((fileUnitList, index) => {
      const from = renamedFrom.get(texts[index].file);
      return fileUnitList.map((unit) => (from ? { ...unit, renamedFrom: from } : unit));
    });
    return { units, warnings: [] };
  }
  const matched = await Promise.all(texts.map(({ file, text }) => matchedUnits(file, { text, match })));
  const committed = new Set(gitFields(repo, { args: ["ls-files", "-z", "--full-name", "--cached", "--", ":/"], input: "" }));
  const changed = new Set(changes.map((change) => change.file));
  const warnings: string[] = [];
  for (const [index, found] of matched.entries()) {
    const { file } = texts[index];
    warnings.push(...found.warnings);
    const notAsHead = found.units.length > 0 && (changed.has(file) || !committed.has(file));
    if (notAsHead) warnings.push(`${file} is not as HEAD has it; commit it before sarhad start, or check sees its other entities as new code`);
  }
  return { units: matched.flatMap((found) => found.units), warnings };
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
