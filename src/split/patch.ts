// Reads git's unified diff and a file's conflict markers into rows an agent can be handed.
import type { Row } from "./pack.ts";

export interface Hunk {
  oldStart: number;
  oldCount: number;
  newStart: number;
  newCount: number;
  rows: Row[];
  removed: number[]; // old-file lines of its `-` rows
  added: number[];   // new-file lines of its `+` rows
}

export interface FilePatch {
  file: string;
  oldFile?: string;
  binary: boolean;
  status?: "added" | "deleted";
  hunks: Hunk[];
}

const HUNK_HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

/** Undoes git's C-style quoting of a path ("a\tb" with octal escapes for other bytes). */
function unquote(path: string): string {
  if (!path.startsWith("\"")) return path;
  const bytes: number[] = [];
  const body = path.slice(1, -1);
  const simple: Record<string, string> = { n: "\n", t: "\t", "\"": "\"", "\\": "\\", a: "\u0007", b: "\b", f: "\f", r: "\r", v: "\v" };
  for (let index = 0; index < body.length; index++) {
    const char = String.fromCodePoint(body.codePointAt(index) ?? 0);
    if (char !== "\\") {
      // By code point, so a character outside the BMP is not split into two halves.
      bytes.push(...Buffer.from(char, "utf8"));
      index += char.length - 1;
      continue;
    }
    const octal = /^[0-7]{3}/.exec(body.slice(index + 1));
    if (octal) {
      bytes.push(Number.parseInt(octal[0], 8));
      index += 3;
      continue;
    }
    const escaped = body[index + 1];
    bytes.push(...Buffer.from(simple[escaped] ?? escaped, "utf8"));
    index += 1;
  }
  return Buffer.from(bytes).toString("utf8");
}

/** `a/x` or `b/x` as git prints it, without the prefix. */
function stripPrefix(path: string): string {
  return unquote(path).replace(/^[ab]\//, "");
}

/** The path of a ---/+++ line: git ends it with a tab when the path holds a space. */
function markerPath(line: string): string {
  return stripPrefix(line.slice(4).replace(/\t$/, ""));
}

/** Both paths of a `diff --git a/x b/y` line; used when no ---/+++ line names them (binary, mode-only, empty). */
function gitLinePaths(line: string): { old: string; now: string } {
  const rest = line.slice("diff --git ".length);
  const quotedPath = "\"(?:[^\"\\\\]|\\\\.)*\"";
  const quoted = new RegExp(`^(${quotedPath}|\\S+) (${quotedPath})$`).exec(rest) ?? new RegExp(`^(${quotedPath}) (.+)$`).exec(rest);
  if (quoted) return { old: stripPrefix(quoted[1]), now: stripPrefix(quoted[2]) };
  // Unquoted paths may hold spaces: a diff without a rename names one path twice, so look from the middle.
  const middle = rest.indexOf(" b/", Math.floor(rest.length / 2) - 2);
  const at = middle >= 0 ? middle : rest.indexOf(" b/");
  return { old: stripPrefix(rest.slice(0, at)), now: stripPrefix(rest.slice(at + 1)) };
}

/** Every file in a `git diff` patch, with its hunks as rows; a row's `line` is its line in the new file. */
export function parsePatch(text: string): FilePatch[] {
  const files: FilePatch[] = [];
  let current: FilePatch | undefined;
  let hunk: Hunk | undefined;
  let nextLine = 0;
  let nextOldLine = 0;
  const lines = text.split("\n");
  if (lines.at(-1) === "") lines.pop();
  for (const line of lines) {
    if (line.startsWith("diff --git ")) {
      const paths = gitLinePaths(line);
      current = { file: paths.now, binary: false, hunks: [] };
      if (paths.old !== paths.now) current.oldFile = paths.old;
      files.push(current);
      hunk = undefined;
      continue;
    }
    if (!current) continue;
    const header = HUNK_HEADER.exec(line);
    if (header) {
      hunk = {
        oldStart: Number(header[1]), oldCount: header[2] === undefined ? 1 : Number(header[2]),
        newStart: Number(header[3]), newCount: header[4] === undefined ? 1 : Number(header[4]),
        rows: [{ text: line }], removed: [], added: [],
      };
      nextLine = hunk.newStart;
      nextOldLine = hunk.oldStart;
      current.hunks.push(hunk);
      continue;
    }
    if (!hunk) {
      metadata(current, line);
      continue;
    }
    if (line.startsWith("\\")) hunk.rows.push({ text: line });
    else if (line.startsWith("-")) {
      hunk.rows.push({ text: line });
      hunk.removed.push(nextOldLine);
      nextOldLine += 1;
    } else {
      hunk.rows.push({ text: line, line: nextLine });
      if (line.startsWith("+")) hunk.added.push(nextLine);
      else nextOldLine += 1;
      nextLine += 1;
    }
  }
  return files;
}

/** The lines between `diff --git` and the first hunk: renames, the ---/+++ paths, binary markers. */
function metadata(patch: FilePatch, line: string): void {
  if (line.startsWith("rename from ")) patch.oldFile = unquote(line.slice("rename from ".length));
  else if (line.startsWith("rename to ")) patch.file = unquote(line.slice("rename to ".length));
  else if (line.startsWith("new file mode ")) patch.status = "added";
  else if (line.startsWith("deleted file mode ")) patch.status = "deleted";
  else if (line.startsWith("+++ ") && line !== "+++ /dev/null") patch.file = markerPath(line);
  else if (line.startsWith("--- ") && line !== "--- /dev/null") {
    const old = markerPath(line);
    if (old !== patch.file) patch.oldFile = old;
  } else if (line.startsWith("Binary files ") || line === "GIT binary patch") patch.binary = true;
}

export interface ConflictRegion {
  start: number;     // line of `<<<<<<<`, 1-based
  end: number;       // line of `>>>>>>>`
  markers: number[]; // every marker line of the block: `<<<<<<<`, `|||||||`, `=======`, `>>>>>>>`
}

export interface RegionOptions {
  markerSize?: number; // git's `conflict-marker-size` for the file; 7 when unset
}

/** A marker line: `size` of one character, then a space and a label or nothing, as git writes it. */
interface MarkerReOptions {
  size: number;
}

function markerRe(char: string, options: MarkerReOptions): RegExp {
  return new RegExp(`^\\${char}{${options.size}}(?:[ \\t\\r]|$)`);
}

/** Each `<<<<<<<` … `>>>>>>>` block in a file, its markers `markerSize` characters long. A block left open runs to the end of the file. */
export function conflictRegions(text: string, options: RegionOptions = {}): ConflictRegion[] {
  const size = options.markerSize ?? 7;
  const [opening, base, middle, closing] = ["<", "|", "=", ">"].map((char) => markerRe(char, { size }));
  const regions: ConflictRegion[] = [];
  const lines = text.split("\n");
  let open: ConflictRegion | undefined;
  for (const [index, line] of lines.entries()) {
    if (open === undefined) {
      if (opening.test(line)) open = { start: index + 1, end: index + 1, markers: [index + 1] };
    } else if (closing.test(line)) {
      regions.push({ ...open, end: index + 1, markers: [...open.markers, index + 1] });
      open = undefined;
    } else if (base.test(line) || middle.test(line)) open.markers.push(index + 1);
  }
  if (open !== undefined) regions.push({ ...open, end: lines.length });
  return regions;
}
