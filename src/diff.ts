// Entity diff of a set of file changes. Matches by qualified path, then pairs leftover
// deletes and adds with the same shape as renames (same file) or moves (other file).
import { type Entity, extract, topOf } from "./entities.ts";
import { changedRows, lineDelta } from "./lines.ts";

export type FileChange = {
  file: string; oldFile?: string; before: string | null; after: string | null;
  /** Its git mode differs: the executable bit, or a file that became a symlink. */
  modeChanged?: boolean;
};
export type ChangeType = "added" | "modified" | "deleted" | "renamed" | "moved" | "cosmetic";
export type TopLevelPart = { changed: boolean; linesAdded: number; linesRemoved: number };
export type Change = {
  file: string; path: string; name: string; top: string; kind: string; type: ChangeType;
  oldFile?: string; oldPath?: string;
  /** The top-level entity `oldPath` is in, as `top` is for `path`. */
  oldTop?: string;
  exported: boolean; headerChanged: boolean; line: number;
  /** The header differs only inside a function initializer's body (`const f = (a) => body`), so the signature is unchanged. */
  initializerBodyOnly?: boolean;
  before?: Entity; after?: Entity;
  fileCreated: boolean;
  newSuppressions: string[]; // suppression comments in `after` that `before` did not have
  linesAdded: number;        // line diff of the entity's text, before to after
  linesRemoved: number;
  imports?: TopLevelPart;    // `<top-level>` only: the import lines
  statements?: TopLevelPart; // `<top-level>` only: every other top-level statement
};

/** The 1-based lines some entity of a file covers: a `<top-level>` entity holds its own rows, every other one its whole range. */
function coveredLines(found: Map<string, Entity>): Set<number> {
  const covered = new Set<number>();
  for (const entity of found.values()) {
    if (entity.lines) for (const line of entity.lines) covered.add(line);
    else for (let line = entity.startLine; line <= entity.endLine; line++) covered.add(line);
  }
  return covered;
}

interface UncoveredOptions {
  afterEntities: Map<string, Entity>;
  beforeEntities: Map<string, Entity>;
}

/** Whether a changed line with text lies outside every entity on its side of the edit; spacing alone (a blank line) does not count. */
interface UncoveredTexts {
  before: string;
  after: string;
}

function hasUncoveredText(texts: UncoveredTexts, options: UncoveredOptions): boolean {
  const rows = changedRows(texts);
  return uncoveredRow(texts.after, { changed: rows.after, covered: coveredLines(options.afterEntities) })
    || uncoveredRow(texts.before, { changed: rows.before, covered: coveredLines(options.beforeEntities) });
}

interface ReorderedOptions {
  other: Map<string, Entity>;
}

/** Whether the top-level entities both sides hold come in another order; members stay inside their container's text. */
function reordered(found: Map<string, Entity>, options: ReorderedOptions): boolean {
  const { other } = options;
  const shared = [...found.values()].filter((entity) => !entity.parent && entity.kind !== "module" && other.has(entity.path));
  const now = new Set(shared.map((entity) => entity.path));
  const earlier = [...other.keys()].filter((path) => now.has(path));
  return [...now].some((path, index) => path !== earlier[index]);
}

interface UncoveredRowOptions {
  changed: number[];
  covered: Set<number>;
}

function uncoveredRow(text: string, options: UncoveredRowOptions): boolean {
  const lines = text.split("\n");
  return options.changed.some((row) => !options.covered.has(row + 1) && lines[row].trim() !== "");
}

function wholeFile(text: string): Entity {
  return {
    path: "<file>", name: "<file>", kind: "file", parent: null, exported: false, text,
    startLine: 1, endLine: text.split("\n").length, tokens: text, shape: text, header: "", suppressions: [],
  };
}

async function entities(file: string, text: string | null) {
  if (text === null) return new Map<string, Entity>();
  const found = (await extract(file, text)) ?? [wholeFile(text)];
  return new Map(found.map((e) => [e.path, e]));
}

/** Suppression comments in `change.after` that `change.before` lacks, counting repeats: a second `// @ts-ignore` is new. */
function newSuppressionsOf(change: Change): string[] {
  const unmatched = [...(change.before?.suppressions ?? [])];
  const fresh: string[] = [];
  for (const comment of change.after?.suppressions ?? []) {
    const at = unmatched.indexOf(comment);
    if (at < 0) fresh.push(comment);
    else unmatched.splice(at, 1);
  }
  return fresh;
}

function finalNewlineChanged(fileChange: FileChange): boolean {
  const { before, after } = fileChange;
  return before !== null && after !== null && before.endsWith("\n") !== after.endsWith("\n");
}

/** The number of a text's last line; a final newline starts no line. */
function lastLine(text: string): number {
  return text.replace(/\n$/, "").split("\n").length;
}

interface RenameSourcesOptions {
  /** The deleted entities; one paired with an added entity is taken out. */
  dels: Change[];
}

/** A declaration under this many tokens, such as `export const a = 1;` (6), says too little for another name in another file to be the same one. */
const MOVE_AND_RENAME_TOKENS = 10;

/** Whether a declaration is too short to call a move when both its name and its file differ; a member goes with its container. */
function isTooShort(entity: Entity | undefined): boolean {
  return entity?.size !== undefined && entity.size < MOVE_AND_RENAME_TOKENS && !entity.path.includes("::");
}

/** The deleted entity each added one came from. The shape blanks the name, so twins pair by name first, then inside one file, then any that is long enough. */
function renameSources(adds: Change[], options: RenameSourcesOptions): Map<Change, Change> {
  const { dels } = options;
  const sources = new Map<Change, Change>();
  for (const shared of ["path", "file", "kind"] as const) {
    for (const add of adds) {
      if (sources.has(add)) continue;
      if (shared === "kind" && isTooShort(add.after)) continue;
      const at = dels.findIndex((del) => del.before?.shape === add.after?.shape && del.kind === add.kind && del[shared] === add[shared]);
      const [del] = at < 0 ? [] : dels.splice(at, 1);
      if (del) sources.set(add, del);
    }
  }
  return sources;
}

/** Whether a change is to a member, which its container's row covers. */
export function isMember(change: Pick<Change, "path" | "top">): boolean {
  return change.path !== change.top;
}

/** The entities know their top-level name; the path alone does not tell it when a test title holds a `::`. */
function setTops(change: Change): void {
  const { before, after, oldPath } = change;
  const entity = after ?? before;
  if (entity) change.top = topOf(entity);
  if (before && oldPath !== undefined) change.oldTop = topOf(before);
}

export async function diffChanges(fcs: FileChange[]): Promise<Change[]> {
  const out: Change[] = [];
  const dels: Change[] = [], adds: Change[] = [];
  for (const fc of fcs) {
    const [b, a] = [await entities(fc.oldFile ?? fc.file, fc.before), await entities(fc.file, fc.after)];
    const mk = (path: string, type: ChangeType, be?: Entity, ae?: Entity): Change => {
      const e = (ae ?? be)!;
      return {
        file: fc.file, path, name: e.name, top: path.split("::")[0], kind: e.kind, type,
        exported: !!(ae?.exported || be?.exported),
        headerChanged: !!(be && ae && be.header !== ae.header),
        line: e.startLine, before: be, after: ae, fileCreated: fc.before === null, newSuppressions: [], linesAdded: 0, linesRemoved: 0,
        ...(fc.oldFile && be ? { oldFile: fc.oldFile } : {}),
      };
    };
    const { before: oldText, after: newText } = fc;
    const movedFile = !!fc.oldFile && fc.oldFile !== fc.file;
    const noEntities = a.size === 0 && b.size === 0;
    // A file moved with no entities before (comment-only) is one whole-file move, so its old path is judged too.
    const commentOnlyMove = movedFile && oldText !== null && newText !== null && b.size === 0;
    if (commentOnlyMove) out.push({ ...mk("<file>", "moved", wholeFile(oldText), wholeFile(newText)), oldPath: "<file>" });
    // A created or deleted comment-only file that git did not pair (a heavy edit makes a move look like delete plus add).
    const unpairedComment = !movedFile && noEntities;
    const createdComment = unpairedComment && oldText === null;
    const deletedComment = unpairedComment && newText === null;
    if (createdComment && newText !== null) {
      out.push(mk("<file>", "added", undefined, wholeFile(newText)));
      continue;
    }
    if (deletedComment && oldText !== null) {
      out.push(mk("<file>", "deleted", wholeFile(oldText)));
      continue;
    }
    for (const [p, ae] of a) {
      const be = b.get(p);
      if (!be) adds.push(mk(p, "added", undefined, ae));
      // The file was moved, so the entity moved with it, edited or not: it left the old path.
      else if (movedFile) out.push({ ...mk(p, "moved", be, ae), oldPath: p });
      else if (be.text === ae.text) {
        // The newline after the last line is no entity's text, yet it changes that line: a cosmetic edit of the entity there.
        if (finalNewlineChanged(fc) && ae.endLine === lastLine(fc.after ?? "")) out.push(mk(p, "cosmetic", be, ae));
        continue;
      }
      else out.push(mk(p, be.tokens === ae.tokens ? "cosmetic" : "modified", be, ae));
    }
    for (const [p, be] of b) if (!a.has(p)) dels.push(mk(p, "deleted", be));
    // A change in no entity's text (a line none covers, such as a comment, a new order, the file's mode) is one whole-file change, so a file no scope claims still reports CREEP.
    const hasBothTexts = !movedFile && oldText !== null && newText !== null;
    const isOneEntity = a.has("<file>") && oldText !== newText;
    const outsideEntities = hasBothTexts && !isOneEntity
      && (fc.modeChanged || reordered(a, { other: b }) || hasUncoveredText({ before: oldText, after: newText }, { afterEntities: a, beforeEntities: b }));
    if (outsideEntities) {
      out.push(mk("<file>", "modified", wholeFile(oldText), wholeFile(newText)));
    }
  }
  // Rename / move: a deleted and an added entity with the same shape (name blanked).
  const sources = renameSources(adds, { dels });
  for (const add of adds) {
    const del = sources.get(add);
    if (del === undefined) { out.push(add); continue; }
    out.push({ ...add, type: del.file === add.file ? "renamed" : "moved", before: del.before,
      oldFile: del.file, oldPath: del.path, exported: add.exported || del.exported });
  }
  out.push(...dels);
  for (const change of out) {
    setTops(change);
    change.newSuppressions = newSuppressionsOf(change);
    const delta = lineDelta({ before: change.before?.text, after: change.after?.text });
    change.linesAdded = delta.added;
    change.linesRemoved = delta.removed;
    const { before: was, after: now } = change;
    change.initializerBodyOnly = !!(was?.initializerHeader && was.initializerHeader === now?.initializerHeader && was.header !== now.header);
    if (change.path === "<top-level>") {
      for (const part of ["imports", "statements"] as const) {
        const before = change.before?.parts?.[part];
        const after = change.after?.parts?.[part];
        const partLines = lineDelta({ before: before?.text || undefined, after: after?.text || undefined });
        const b = before?.tokens ?? "";
        const a = after?.tokens ?? "";
        // A moved part's code arrives in another file, so any code on either side counts as changed.
        const changed = b !== a || (change.type === "moved" && (b !== "" || a !== ""));
        change[part] = { changed, linesAdded: partLines.added, linesRemoved: partLines.removed };
      }
      // Order matters (Python, Zig): a reordering shows up in the whole entity even when each part reads the same.
      const entityChanged = (change.before?.tokens ?? "") !== (change.after?.tokens ?? "");
      const partsSayChanged = Boolean(change.imports?.changed || change.statements?.changed);
      const reordered = entityChanged && !partsSayChanged;
      if (reordered && change.statements) {
        change.statements = { ...change.statements, changed: true };
      }
    }
  }
  // Members of an added, deleted or moved entity are reported once, by their container.
  const wholeChanges = out.filter((c) => c.type === "added" || c.type === "deleted" || c.type === "moved");
  const whole = new Set(wholeChanges.map((c) => `${c.file}|${c.path}`));
  const ancestors = (p: string) => p.split("::").slice(0, -1).map((_, i, a) => a.slice(0, i + 1).join("::"));
  const reported = out.filter((change) => !isMember(change) || !ancestors(change.path).some((path) => whole.has(`${change.file}|${path}`)));
  return reported.sort((x, y) => x.file.localeCompare(y.file) || x.line - y.line);
}
