import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { tmpdir } from "node:os";

const CLI = fileURLToPath(new URL("../cli.ts", import.meta.url));

interface JsonUnit { file: string; lines?: [number, number]; entities: string[] }
interface JsonReport { chunks: { units: JsonUnit[] }[] }

interface SarhadOptions { cwd: string }
interface GitOptions { args: string[] }
interface PointOptions { target: string; text: string }
interface LinkConflict {
  files: Record<string, string>; // the base commit, besides t.txt and link
  link: { base: string; side: string; main: string }; // where `link` points on each side
}

function sarhad(args: string[], options: SarhadOptions) {
  return spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", cwd: options.cwd, timeout: 60_000 });
}

function git(cwd: string, options: GitOptions): void {
  // Fixed dates keep each commit's SHA the same on every run: the conflict prompt names the sides' short SHAs, and their tokens move the chunk budget.
  const date = "1700000000 +0000";
  const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t", GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date };
  spawnSync("git", options.args, { cwd, encoding: "utf8", timeout: 60_000, env });
}

/** Runs `split conflict --json` in the repo and returns the units of every chunk. */
function conflictUnits(repo: string): JsonUnit[] {
  const run = sarhad(["split", "conflict", "--max-tokens", "2000", "--json"], { cwd: repo });
  assert.equal(run.status, 0, run.stderr);
  const report: JsonReport = JSON.parse(run.stdout);
  return report.chunks.flatMap((chunk) => chunk.units);
}

/** A repo left mid-merge: `link` and t.txt conflict between main and side. */
function linkConflict(conflict: LinkConflict): string {
  const repo = mkdtempSync(join(tmpdir(), "sarhad-conflict-"));
  git(repo, { args: ["init", "-q", "-b", "main"] });
  for (const [path, text] of Object.entries({ ...conflict.files, "t.txt": "base" })) {
    mkdirSync(join(repo, path, ".."), { recursive: true });
    writeFileSync(join(repo, path), text);
  }
  symlinkSync(conflict.link.base, join(repo, "link"));
  git(repo, { args: ["add", "-A"] });
  git(repo, { args: ["commit", "-qm", "base"] });
  git(repo, { args: ["checkout", "-qb", "side"] });
  point(repo, { target: conflict.link.side, text: "side" });
  git(repo, { args: ["commit", "-qam", "side"] });
  git(repo, { args: ["checkout", "-q", "main"] });
  point(repo, { target: conflict.link.main, text: "main" });
  git(repo, { args: ["commit", "-qam", "main"] });
  git(repo, { args: ["merge", "-q", "side"] });
  return repo;
}

function point(repo: string, options: PointOptions): void {
  rmSync(join(repo, "link"));
  symlinkSync(options.target, join(repo, "link"));
  writeFileSync(join(repo, "t.txt"), options.text);
}

test("conflict: a symlink conflict is a note and the other files still split", () => {
  const folder = linkConflict({ files: { "d1/k": "", "d2/k": "", "d3/k": "" }, link: { base: "d1", side: "d2", main: "d3" } });
  const folderUnits = conflictUnits(folder);
  assert.ok(folderUnits.some((unit) => unit.file === "t.txt" && unit.lines !== undefined));
  const folderLink = folderUnits.filter((unit) => unit.file === "link");
  assert.equal(folderLink.length, 1);
  assert.equal(folderLink[0].lines, undefined);
  assert.deepEqual(folderLink[0].entities, []);

  const file = linkConflict({ files: { "other.txt": "other" }, link: { base: "other.txt", side: "t.txt", main: "./t.txt" } });
  const fileUnits = conflictUnits(file);
  assert.ok(fileUnits.some((unit) => unit.file === "t.txt" && unit.lines !== undefined));
  const fileLink = fileUnits.filter((unit) => unit.file === "link");
  assert.equal(fileLink.length, 1);
  assert.equal(fileLink[0].lines, undefined);
  assert.deepEqual(fileLink[0].entities, []);
});

test("conflict: a path deleted on one side keeps the deleted note", () => {
  const repo = mkdtempSync(join(tmpdir(), "sarhad-conflict-"));
  git(repo, { args: ["init", "-q", "-b", "main"] });
  writeFileSync(join(repo, "gone.txt"), "base\n");
  writeFileSync(join(repo, "keep.txt"), "keep\n");
  git(repo, { args: ["add", "-A"] });
  git(repo, { args: ["commit", "-qm", "base"] });
  git(repo, { args: ["checkout", "-qb", "side"] });
  git(repo, { args: ["rm", "-q", "gone.txt"] });
  git(repo, { args: ["commit", "-qm", "side"] });
  git(repo, { args: ["checkout", "-q", "main"] });
  writeFileSync(join(repo, "gone.txt"), "main edit\n");
  git(repo, { args: ["commit", "-qam", "main"] });
  git(repo, { args: ["merge", "-q", "side"] });
  rmSync(join(repo, "gone.txt"));

  const gone = conflictUnits(repo).filter((unit) => unit.file === "gone.txt");
  assert.equal(gone.length, 1);
  assert.equal(gone[0].lines, undefined);
});

interface AttributeMergeOptions { base: string; side: string } // the .gitattributes text on the base and side commits; "" means no file

/** A repo left mid-merge: a.txt conflicts, and the merge changes the `conflict-marker-size` attribute in .gitattributes. */
function attributeMerge(options: AttributeMergeOptions): string {
  const repo = mkdtempSync(join(tmpdir(), "sarhad-conflict-"));
  git(repo, { args: ["init", "-q", "-b", "main"] });
  writeFileSync(join(repo, "a.txt"), "a\nb\nc\n");
  if (options.base) writeFileSync(join(repo, ".gitattributes"), options.base);
  git(repo, { args: ["add", "-A"] });
  git(repo, { args: ["commit", "-qm", "base"] });
  git(repo, { args: ["checkout", "-qb", "side"] });
  git(repo, { args: ["rm", "-q", "--ignore-unmatch", ".gitattributes"] });
  if (options.side) writeFileSync(join(repo, ".gitattributes"), options.side);
  writeFileSync(join(repo, "a.txt"), "a\nS\nc\n");
  git(repo, { args: ["add", "-A"] });
  git(repo, { args: ["commit", "-qm", "side"] });
  git(repo, { args: ["checkout", "-q", "main"] });
  writeFileSync(join(repo, "a.txt"), "a\nM\nc\n");
  git(repo, { args: ["commit", "-qam", "main"] });
  git(repo, { args: ["merge", "-q", "side"] });
  return repo;
}

test("conflict: a merge that changes conflict-marker-size still finds its blocks", () => {
  // The merge adds the attribute: git wrote 7-character markers (HEAD has none), the working tree now says 10.
  const added = conflictUnits(attributeMerge({ base: "", side: "*.txt conflict-marker-size=10\n" })).filter((unit) => unit.file === "a.txt");
  assert.equal(added.length, 1);
  assert.notEqual(added[0].lines, undefined);

  // The merge removes the attribute: git wrote 10-character markers (HEAD has the attribute), the working tree now has none.
  const removed = conflictUnits(attributeMerge({ base: "*.txt conflict-marker-size=10\n", side: "" })).filter((unit) => unit.file === "a.txt");
  assert.equal(removed.length, 1);
  assert.notEqual(removed[0].lines, undefined);
});

interface AdjacentBlocksOptions { conflictStyle: string }

/** A repo left mid-merge: f.txt has two conflict blocks separated by one shared line (`keep`), as git writes them with diff3. */
function adjacentBlocks(options: AdjacentBlocksOptions): string {
  const repo = mkdtempSync(join(tmpdir(), "sarhad-conflict-"));
  git(repo, { args: ["init", "-q", "-b", "main"] });
  git(repo, { args: ["config", "merge.conflictStyle", options.conflictStyle] });
  writeFileSync(join(repo, "f.txt"), "X\nkeep\nY\n");
  git(repo, { args: ["add", "-A"] });
  git(repo, { args: ["commit", "-qm", "base"] });
  git(repo, { args: ["checkout", "-qb", "side"] });
  writeFileSync(join(repo, "f.txt"), "X2\nkeep\nY2\n");
  git(repo, { args: ["commit", "-qam", "side"] });
  git(repo, { args: ["checkout", "-q", "main"] });
  writeFileSync(join(repo, "f.txt"), "X1\nkeep\nY1\n");
  git(repo, { args: ["commit", "-qam", "main"] });
  git(repo, { args: ["merge", "-q", "side"] });
  return repo;
}

test("conflict: a block's context stops at the neighbouring block", () => {
  const repo = adjacentBlocks({ conflictStyle: "diff3" });
  const blocks: [number, number][] = [[1, 7], [9, 15]]; // f.txt: block 1 is lines 1-7, `keep` is line 8, block 2 is lines 9-15
  const units = conflictUnits(repo).filter((unit) => unit.file === "f.txt");
  assert.equal(units.length, 2);
  assert.deepEqual(units[0].lines, [1, 8]);
  assert.deepEqual(units[1].lines, [8, 15]);
  // No unit's context reaches into another block's lines.
  for (const [index, unit] of units.entries()) {
    const [from, last] = unit.lines ?? [0, 0];
    for (const [other, [start, end]] of blocks.entries()) {
      if (other === index) continue;
      const unitNumber = index + 1;
      const blockNumber = other + 1;
      const unitLabel = `unit ${unitNumber} [${from},${last}]`;
      const blockLabel = `block ${blockNumber} [${start},${end}]`;
      assert.ok(last < start || from > end, `${unitLabel} overlaps ${blockLabel}`);
    }
  }
});

/** A repo left mid-merge: h.ts has one conflict block over twelve four-line functions, changed on both sides. */
function handlerConflict(): string {
  const repo = mkdtempSync(join(tmpdir(), "sarhad-conflict-"));
  git(repo, { args: ["init", "-q", "-b", "main"] });
  const base = Array.from({ length: 12 }, (_, index) => {
    const number = index + 1;
    return `export function handler${number}() {\n  return ${number};\n}\n\n`;
  }).join("");
  writeFileSync(join(repo, "h.ts"), base);
  git(repo, { args: ["add", "-A"] });
  git(repo, { args: ["commit", "-qm", "base"] });
  git(repo, { args: ["checkout", "-qb", "side"] });
  writeFileSync(join(repo, "h.ts"), base.replace(/return (\d+);/g, "return $1 + 1;"));
  git(repo, { args: ["commit", "-qam", "side"] });
  git(repo, { args: ["checkout", "-q", "main"] });
  writeFileSync(join(repo, "h.ts"), base.replace(/return (\d+);/g, "return $1 * 2;"));
  git(repo, { args: ["commit", "-qam", "main"] });
  git(repo, { args: ["merge", "-q", "side"] });
  return repo;
}

test("conflict: a block cut into parts names only the entities each part shows", () => {
  const repo = handlerConflict();
  const run = sarhad(["split", "conflict", "--max-tokens", "260", "--json"], { cwd: repo });
  assert.equal(run.status, 0, run.stderr);
  const report: JsonReport = JSON.parse(run.stdout);
  const units: JsonUnit[] = [];
  for (const chunk of report.chunks) for (const unit of chunk.units) if (unit.file === "h.ts") units.push(unit);
  assert.ok(units.length > 1, "the block is cut into parts");
  // The first part shows the top of the block, where handler1 is; handler12 is at the far end and must not be named there.
  const first = units[0];
  const firstNames = first.entities.join(", ");
  assert.deepEqual(first.lines?.[0], 1);
  assert.ok(first.entities.includes("handler1"), `first part names ${firstNames}`);
  assert.ok(!first.entities.includes("handler12"), `first part names ${firstNames}`);
  const last = units[units.length - 1];
  const lastNames = last.entities.join(", ");
  assert.ok(last.entities.includes("handler12"), `last part names ${lastNames}`);
  assert.ok(!last.entities.includes("handler1"), `last part names ${lastNames}`);
});

/** A repo left mid-merge: rr.txt is renamed to main.txt on main and to side.txt on side, so git reports a rename/rename conflict. */
function renameConflict(): string {
  const repo = mkdtempSync(join(tmpdir(), "sarhad-conflict-"));
  git(repo, { args: ["init", "-q", "-b", "main"] });
  writeFileSync(join(repo, "rr.txt"), "rename me please\nline two\nline three\n");
  git(repo, { args: ["add", "-A"] });
  git(repo, { args: ["commit", "-qm", "base"] });
  git(repo, { args: ["checkout", "-qb", "side"] });
  git(repo, { args: ["mv", "rr.txt", "side.txt"] });
  git(repo, { args: ["commit", "-qm", "side"] });
  git(repo, { args: ["checkout", "-q", "main"] });
  git(repo, { args: ["mv", "rr.txt", "main.txt"] });
  git(repo, { args: ["commit", "-qm", "main"] });
  git(repo, { args: ["merge", "-q", "side"] });
  return repo;
}

interface NotesOptions { files: string[] }

/** Runs `split conflict --out` in the repo and returns the note written under each of the given files. */
function notesOf(repo: string, options: NotesOptions): Map<string, string> {
  const out = mkdtempSync(join(tmpdir(), "sarhad-out-"));
  const run = sarhad(["split", "conflict", "--max-tokens", "2000", "--out", out], { cwd: repo });
  assert.equal(run.status, 0, run.stderr);
  const notes = new Map<string, string>();
  for (const chunk of readdirSync(out)) {
    let file = "";
    for (const line of readFileSync(join(out, chunk), "utf8").split("\n")) {
      if (line.startsWith("## ")) {
        file = line.slice(3);
        continue;
      }
      const isNote = file !== "" && !notes.has(file) && line !== "" && line !== "```";
      if (isNote) notes.set(file, line);
    }
  }
  return new Map(options.files.map((file) => [file, notes.get(file) ?? ""]));
}

test("conflict: a rename on both sides gets notes that match it", () => {
  const renamed = notesOf(renameConflict(), { files: ["rr.txt", "main.txt", "side.txt"] });
  assert.equal(renamed.get("rr.txt"), "deleted on both sides (each side renamed it): remove it (git rm) once the new names are resolved");
  assert.equal(renamed.get("main.txt"), "added on the upper side only (a rename there): keep it (git add) or remove it (git rm)");
  assert.equal(renamed.get("side.txt"), "added on the lower side only (a rename there): keep it (git add) or remove it (git rm)");

  // A delete/modify conflict whose file is gone from the working tree gets the note for a missing file.
  const repo = mkdtempSync(join(tmpdir(), "sarhad-conflict-"));
  git(repo, { args: ["init", "-q", "-b", "main"] });
  writeFileSync(join(repo, "gone.txt"), "base\n");
  git(repo, { args: ["add", "-A"] });
  git(repo, { args: ["commit", "-qm", "base"] });
  git(repo, { args: ["checkout", "-qb", "side"] });
  git(repo, { args: ["rm", "-q", "gone.txt"] });
  git(repo, { args: ["commit", "-qm", "side"] });
  git(repo, { args: ["checkout", "-q", "main"] });
  writeFileSync(join(repo, "gone.txt"), "main edit\n");
  git(repo, { args: ["commit", "-qam", "main"] });
  git(repo, { args: ["merge", "-q", "side"] });
  rmSync(join(repo, "gone.txt"));
  const gone = notesOf(repo, { files: ["gone.txt"] });
  assert.equal(gone.get("gone.txt"), "deleted in the working tree: take the upper side (git checkout --ours), the lower side (git checkout --theirs) or remove it (git rm)");
});

interface EdgeSideOptions { close: string; header: string }

/** e.ts: the block covers f's closing brace and g's header, so it runs from inside f to inside g; before and after lie outside it. */
function edgeSide(options: EdgeSideOptions): string {
  return `export function before() {\n  return 0;\n}\n\nexport function f() {\n  return 1;\n${options.close}\n${options.header}\n  return 2;\n}\n\nexport function after() {\n  return 3;\n}\n`;
}

function edgeConflict(): string {
  const repo = mkdtempSync(join(tmpdir(), "sarhad-conflict-"));
  git(repo, { args: ["init", "-q", "-b", "main"] });
  writeFileSync(join(repo, "e.ts"), edgeSide({ close: "}", header: "export function g() {" }));
  git(repo, { args: ["add", "-A"] });
  git(repo, { args: ["commit", "-qm", "base"] });
  git(repo, { args: ["checkout", "-qb", "side"] });
  writeFileSync(join(repo, "e.ts"), edgeSide({ close: "} // a", header: "export function g() { // a" }));
  git(repo, { args: ["commit", "-qam", "side"] });
  git(repo, { args: ["checkout", "-q", "main"] });
  writeFileSync(join(repo, "e.ts"), edgeSide({ close: "} // b", header: "export function g() { // b" }));
  git(repo, { args: ["commit", "-qam", "main"] });
  git(repo, { args: ["merge", "-q", "side"] });
  return repo;
}

test("conflict: a block names the definitions it touches at its edges", () => {
  const repo = edgeConflict();
  const names: string[] = [];
  for (const unit of conflictUnits(repo)) if (unit.file === "e.ts") names.push(...unit.entities);
  // f ends inside the block and g starts inside it; before and after are wholly outside, one above the block and one below.
  assert.deepEqual(names.sort(), ["f", "g"]);
});

test("conflict: markers sized by an untracked .gitattributes are still found", () => {
  const repo = mkdtempSync(join(tmpdir(), "sarhad-conflict-"));
  git(repo, { args: ["init", "-q", "-b", "main"] });
  mkdirSync(join(repo, "sub dir"));
  writeFileSync(join(repo, "sub dir", "a.ts"), "export function a() {\n  return 1;\n}\n");
  git(repo, { args: ["add", "-A"] });
  git(repo, { args: ["commit", "-qm", "base"] });
  git(repo, { args: ["checkout", "-qb", "side"] });
  writeFileSync(join(repo, "sub dir", "a.ts"), "export function a() {\n  return 3;\n}\n");
  git(repo, { args: ["commit", "-qam", "side"] });
  git(repo, { args: ["checkout", "-q", "main"] });
  writeFileSync(join(repo, "sub dir", "a.ts"), "export function a() {\n  return 2;\n}\n");
  git(repo, { args: ["commit", "-qam", "main"] });
  // Not committed, so HEAD does not have it, but the merge's markers take its size.
  writeFileSync(join(repo, "sub dir", ".gitattributes"), "*.ts conflict-marker-size=10\n");
  git(repo, { args: ["merge", "-q", "side"] });

  const units = conflictUnits(repo).filter((unit) => unit.file === "sub dir/a.ts");
  assert.equal(units.length, 1);
  assert.notEqual(units[0].lines, undefined);
});

/** A repo left mid-merge: a.ts is renamed to b.ts on main and to c.ts on side, and both sides edit the same line. */
function renameEditConflict(): string {
  const repo = mkdtempSync(join(tmpdir(), "sarhad-conflict-"));
  git(repo, { args: ["init", "-q", "-b", "main"] });
  writeFileSync(join(repo, "a.ts"), "export function a() {\n  return 1;\n}\n");
  git(repo, { args: ["add", "-A"] });
  git(repo, { args: ["commit", "-qm", "base"] });
  git(repo, { args: ["checkout", "-qb", "side"] });
  git(repo, { args: ["mv", "a.ts", "c.ts"] });
  writeFileSync(join(repo, "c.ts"), "export function a() {\n  return 3;\n}\n");
  git(repo, { args: ["commit", "-qam", "side"] });
  git(repo, { args: ["checkout", "-q", "main"] });
  git(repo, { args: ["mv", "a.ts", "b.ts"] });
  writeFileSync(join(repo, "b.ts"), "export function a() {\n  return 2;\n}\n");
  git(repo, { args: ["commit", "-qam", "main"] });
  git(repo, { args: ["merge", "-q", "side"] });
  return repo;
}

test("conflict: a rename on both sides with an edit on both shows its blocks", () => {
  const units = conflictUnits(renameEditConflict());
  for (const file of ["b.ts", "c.ts"]) {
    const blocks = units.filter((unit) => unit.file === file);
    assert.ok(blocks.length > 0, `${file} has no unit`);
    assert.ok(blocks.every((unit) => unit.lines !== undefined), `${file} shows a note, not its block`);
  }
});
