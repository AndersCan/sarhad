// Where a split's units come from: a review's diff, a merge's conflicts, or the files an implementation touches.
import { type Change, diffChanges } from "../diff.ts";
import { type ConflictRegion, conflictRegions, type FilePatch, type Hunk, parsePatch } from "./patch.ts";
import { type Entity, extract, supported } from "../entities.ts";
import { baseMarkdown, type BlockBase, blockBases } from "./conflict/base.ts";
import { conflictTopLevel, type Misread } from "./conflict/top-level.ts";
import { fileChanges, git, gitFields, ignored, type StageEntry, workingPatch, zdiff3Conflict } from "../git.ts";
import { headerSpan } from "../implement/header.ts";
import type { RepoSource } from "../implement/imported.ts";
import { matchedUnits } from "../implement/match.ts";
import { type MarkerlessKind, markerlessNote } from "./conflict/sides.ts";
import { lstatSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { type Row, type Unit, unitOf } from "./pack.ts";
import { estimateTokens } from "./tokens.ts";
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

/** An unmerged path and the index entries git lists for it: stage 1 the base, 2 ours, 3 theirs. */
interface UnmergedFile {
  path: string;
  entries: StageEntry[];
  /** The base, upper and lower entries of a rename/rename whose paths git lists apart; undefined when they are not paired. */
  pairedEntries?: StageEntry[];
  /** True for a file git lists with no base and not both sides, that no pairing could give a base to. */
  renamedUnpaired: boolean;
}

/** Paths git holds as unmerged, from the repo root. */
function unmergedFiles(repo: string): UnmergedFile[] {
  const entries = git(repo, ["ls-files", "-u", "-z", "--full-name", "--", ":/"]).split("\0").filter(Boolean);
  const stages = new Map<string, StageEntry[]>();
  for (const entry of entries) {
    // Each entry is `<mode> <sha> <stage>\t<path>`.
    const tab = entry.indexOf("\t");
    const path = entry.slice(tab + 1);
    const [mode, sha, stage] = entry.slice(0, tab).split(" ");
    stages.set(path, [...(stages.get(path) ?? []), { stage: Number(stage), mode, sha }]);
  }
  return pairRenames({ repo, files: [...stages].map(([path, found]) => ({ path, entries: found, renamedUnpaired: false })) });
}

/**
 * In a rename/rename, git lists the base, upper and lower under three paths. When each of those lists exactly one path,
 * every file lacking a base or a side gets all three entries; otherwise such a file is flagged as renamed and unpaired.
 */
function pairRenames(options: PairRenamesOptions): UnmergedFile[] {
  const { repo, files } = options;
  const [base, upper, lower] = [1, 2, 3].map((stage) => loneStageFiles(files, { stage }));
  const paired = base.length === 1 && upper.length === 1 && lower.length === 1
    ? pairedSides(repo, { base: base[0].entries[0], upper: upper[0], lower: lower[0] })
    : undefined;
  return files.map((file) => {
    const stages = file.entries.map((entry) => entry.stage);
    const hasBase = stages.includes(1);
    const hasBothSides = stages.includes(2) && stages.includes(3);
    if (hasBase || hasBothSides) return file;
    return { ...file, pairedEntries: paired, renamedUnpaired: paired === undefined };
  });
}

interface PairRenamesOptions {
  repo: string;
  files: UnmergedFile[];
}

/** The paths git lists one stage each for in a rename/rename, with the stage entry each one holds. */
interface PairedSidesOptions {
  base: StageEntry;
  upper: UnmergedFile;
  lower: UnmergedFile;
}

/**
 * The three entries of a rename/rename as stage blobs. Git writes the marker text into the upper and lower index entries,
 * so each side is read from its commit instead (HEAD for upper, MERGE_HEAD for lower). Undefined when a commit cannot be read.
 */
function pairedSides(repo: string, options: PairedSidesOptions): StageEntry[] | undefined {
  const { base, upper, lower } = options;
  try {
    const upperSha = git(repo, ["rev-parse", `HEAD:${upper.path}`]);
    const lowerSha = git(repo, ["rev-parse", `MERGE_HEAD:${lower.path}`]);
    return [base, { stage: 2, mode: upper.entries[0].mode, sha: upperSha }, { stage: 3, mode: lower.entries[0].mode, sha: lowerSha }];
  } catch {
    return undefined;
  }
}

/** The files whose only index entry is at the options' stage. */
interface LoneStageFilesOptions {
  stage: number;
}

function loneStageFiles(files: UnmergedFile[], options: LoneStageFilesOptions): UnmergedFile[] {
  return files.filter((file) => file.entries.length === 1 && file.entries[0].stage === options.stage);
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

export interface ConflictSelection extends Selection {
  /** The units' share of --max-tokens: a block whose base would take it over shows the block alone. */
  budget: number;
}

/** One unit per conflict block in each unmerged file, with a few lines around it and its base; a file with no markers is one note. */
export async function conflictUnits(repo: string, options: ConflictSelection): Promise<Unit[]> {
  const top = topOf(repo);
  const unmerged = unmergedFiles(repo).filter((entry) => selected(entry.path, options));
  const paths = unmerged.map((entry) => entry.path);
  // Git writes the markers with the attribute HEAD had; the working tree's size is the fallback for a .gitattributes HEAD does not have.
  const headSizes = markerSizes(top, { files: paths, source: "HEAD" });
  const sizes = markerSizes(top, { files: paths });
  const perFile = await Promise.all(unmerged.map((entry) => fileConflictUnits(top, { file: entry.path, entries: entry.entries, pairedEntries: entry.pairedEntries, renamedUnpaired: entry.renamedUnpaired, headMarkerSize: headSizes.get(entry.path), markerSize: sizes.get(entry.path), budget: options.budget })));
  return perFile.flat();
}

interface FileConflictUnitsOptions {
  file: string;
  entries: StageEntry[];
  pairedEntries: StageEntry[] | undefined;
  renamedUnpaired: boolean;
  headMarkerSize: number | undefined;
  markerSize: number | undefined;
  budget: number;
}

async function fileConflictUnits(top: string, options: FileConflictUnitsOptions): Promise<Unit[]> {
  const { file, entries, pairedEntries, headMarkerSize, markerSize } = options;
  const stages = entries.map((entry) => entry.stage);
  const absolute = join(top, file);
  const stat = lstatSync(absolute, { throwIfNoEntry: false });
  if (!stat) return [noteUnit(file, markerlessNote(stages, { kind: "missing" }))];
  // A link is not read through: a link to a file would repeat that file's markers, and a link to a folder or a submodule cannot be read.
  if (!stat.isFile()) return [noteUnit(file, markerlessNote(stages, { kind: "link" }))];
  const text = readFileSync(absolute, "utf8");
  // Git makes the markers one character longer for a conflict inside a rename, so a file with none at the usual size gets one more try.
  const sizesToTry = [headMarkerSize ?? 7, markerSize ?? 7, (headMarkerSize ?? markerSize ?? 7) + 1];
  const tried = sizesToTry.map((size) => ({ size, regions: conflictRegions(text, { markerSize: size }) }));
  const sized = tried.find((found) => found.regions.length > 0);
  if (sized === undefined) {
    const kind: MarkerlessKind = text.includes("\0") ? "binary" : "text";
    return [noteUnit(file, markerlessNote(stages, { kind }))];
  }
  const { regions } = sized;
  const lines = linesOf(text);
  const blanked = await extract(file, withoutMarkers(text, { regions }));
  const tops = (blanked ?? []).filter((entity) => entity.parent === null && entity.path !== "<top-level>");
  // `check` reads the file as it is, markers and all, so its names (`format#2` for a second copy) are what a scope must list.
  const raw = blanked === null ? [] : ((await extract(file, text)) ?? []).filter((entity) => entity.parent === null && entity.path !== "<top-level>");
  const rawNames = new Set(raw.map((entity) => entity.path));
  // Markers can hide whole definitions from that reading, even outside the blocks: once resolved, `check` sees them added.
  const hidden = tops.some((entity) => !rawNames.has(entity.path));
  const bases = basesOf(top, { file, text, entries: pairedEntries ?? entries, renamedUnpaired: options.renamedUnpaired, markerSize: sized.size, sizesToTry });
  const units = regions.map((region, index) => {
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
    const claims = blanked === null ? "any" as const : { edit: claimedNames(raw, { region, shown: [...spans.keys()] }), add: hidden };
    const unit = unitOf({ file, rows, entities: [...spans.keys()], spans: Object.fromEntries(spans), claims });
    const shown = withBase(unit, bases[index]);
    return shown.tokens > options.budget && bases[index].kind === "shown" ? withBase(unit, { kind: "dropped" }) : shown;
  });
  if (blanked === null) return units;
  const names = units.flatMap((unit) => (unit.claims === undefined || unit.claims === "any" ? [] : unit.claims.edit));
  const { statementLines, isEdited, misread } = await conflictTopLevel(file, { text, regions, rule: { edit: uniqueNames(names), add: hidden } });
  const added = units.map((): string[] => []);
  for (const definition of misread) added[blockOf(definition, { regions, units })].push(definition.name);
  return units.map((unit, index) => {
    const claims = unit.claims === undefined || unit.claims === "any" ? unit.claims : { ...unit.claims, edit: uniqueNames([...unit.claims.edit, ...added[index]]) };
    return { ...unit, claims, statementLines, ...(isEdited ? { editsTopLevel: true as const } : {}) };
  });
}

interface BlockOfOptions {
  regions: ConflictRegion[];
  /** One per region, in the same order. */
  units: Unit[];
}

/** The index of the block whose resolution changes a misread definition: the one naming what it reads as a member of, else the last one above it, else the first. */
function blockOf(definition: Misread, options: BlockOfOptions): number {
  const { regions, units } = options;
  const { inside, line } = definition;
  const holder = units.findIndex((unit) => typeof unit.claims === "object" && inside !== undefined && unit.claims.edit.includes(inside));
  if (holder >= 0) return holder;
  return Math.max(0, regions.findLastIndex((region) => region.start <= line));
}

interface ClaimedNamesOptions {
  region: ConflictRegion;
  /** The block's names without markers, `#n` dropped. */
  shown: string[];
}

/**
 * The names `check` will see a block's resolution change: those of the file as it is (markers and all) that the block
 * touches, then every other copy of a name among them or among `shown` (`f#3` becomes `f#2` when a block drops a copy of `f`).
 */
function claimedNames(raw: Entity[], options: ClaimedNamesOptions): string[] {
  const { region, shown } = options;
  const touched: string[] = [];
  for (const entity of raw) if (entity.startLine <= region.end && region.start <= entity.endLine) touched.push(entity.path);
  const stems = new Set([...touched, ...shown].map(stemOf));
  const copies: string[] = [];
  for (const entity of raw) if (stems.has(stemOf(entity.path))) copies.push(entity.path);
  return uniqueNames([...touched, ...shown, ...copies]);
}

/** A name without the `#n` numbering sarhad gives a second and later copy. */
function stemOf(name: string): string {
  return name.replace(/#\d+$/, "");
}

/** A unit with its block's base, the base's markdown and the blank line before it counted. */
function withBase(unit: Unit, base: BlockBase): Unit {
  return { ...unit, base, tokens: unit.tokens + estimateTokens(`\n${baseMarkdown(base)}\n`) };
}

interface BasesOfOptions {
  file: string;
  text: string;
  entries: StageEntry[];
  /** True when the file is one side of a rename/rename whose base git does not list under it. */
  renamedUnpaired: boolean;
  markerSize: number;
  /** The marker sizes the working file was tried at. */
  sizesToTry: number[];
}

/**
 * Each block's base: none when git has no base stage (both sides added the file), else from git's zdiff3 re-creation of the conflict.
 * A rename/rename file git gives no base for is unknown, not added.
 */
function basesOf(top: string, options: BasesOfOptions): BlockBase[] {
  const { file, text, entries, renamedUnpaired, markerSize, sizesToTry } = options;
  const count = conflictRegions(text, { markerSize }).length;
  function all(base: BlockBase): BlockBase[] {
    return Array.from({ length: count }, () => base);
  }
  if (!entries.some((entry) => entry.stage === 1)) {
    return all(renamedUnpaired ? { kind: "unknown", why: "git keeps this file's base under another path, and it is not paired with this file" } : { kind: "added" });
  }
  const rendered = zdiff3Conflict(top, { file, entries });
  if (rendered === undefined) return all({ kind: "unknown", why: "git could not re-create the conflict with its base" });
  // The re-created markers have the attribute's size, or git's default: a rename's extra character is not added there.
  const renderedMarkerSize = [markerSize, ...sizesToTry].find((size) => conflictRegions(rendered, { markerSize: size }).length > 0) ?? markerSize;
  return blockBases({ working: text, workingMarkerSize: markerSize, rendered, renderedMarkerSize });
}

/** A unit for a whole-file decision: no markers to edit, so its scope is the file. */
function noteUnit(file: string, note: string): Unit {
  return unitOf({ file, rows: [{ text: note }], entities: [], claims: "any" });
}

interface ImplementSelection extends Selection {
  /** --match: only top-level entities whose text matches one of these are units. */
  match?: RegExp[];
  isFile?: (path: string) => boolean;
  readText?: (path: string) => string;
}

/** Whether `path` is a regular file: not a link, a folder or nothing. */
function unsafeIsFile(path: string): boolean {
  return lstatSync(path, { throwIfNoEntry: false })?.isFile() ?? false;
}

function unsafeReadText(path: string): string {
  return readFileSync(path, "utf8");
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
  const { match, isFile = unsafeIsFile, readText = unsafeReadText } = options;
  if (!match) {
    const tiled = await Promise.all(texts.map(({ file, text }) => fileUnits(file, text)));
    const units = tiled.flatMap((fileUnitList, index) => {
      const from = renamedFrom.get(texts[index].file);
      return fileUnitList.map((unit) => (from ? { ...unit, renamedFrom: from } : unit));
    });
    return { units, warnings: [] };
  }
  /** A regular file's text; undefined for anything else, or for text that holds a NUL. */
  function read(file: string): string | undefined {
    const absolute = join(top, file);
    if (!isFile(absolute)) return undefined;
    const text = readText(absolute);
    return text.includes("\0") ? undefined : text;
  }
  const source: RepoSource = { files: new Set(tracked.filter((file) => !ignored(file))), read };
  const matched = await Promise.all(texts.map(({ file, text }) => matchedUnits(file, { text, match, source })));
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
