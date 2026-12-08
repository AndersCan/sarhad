import { test } from "node:test";
import assert from "node:assert/strict";
import { conflictRegions, parsePatch } from "./patch.ts";

test("parsePatch: modified file with two hunks numbers new-file lines", () => {
  const patch = [
    "diff --git a/src/a.ts b/src/a.ts",
    "index 1111111..2222222 100644",
    "--- a/src/a.ts",
    "+++ b/src/a.ts",
    "@@ -1,3 +1,3 @@",
    " line1",
    "-old2",
    "+new2",
    " line3",
    "@@ -10,2 +10,3 @@",
    " ten",
    "+inserted",
    " eleven",
    "\\ No newline at end of file",
    "",
  ].join("\n");
  const [file] = parsePatch(patch);
  assert.equal(file.file, "src/a.ts");
  assert.equal(file.oldFile, undefined);
  assert.equal(file.binary, false);
  assert.equal(file.hunks.length, 2);

  const [first, second] = file.hunks;
  assert.deepEqual(
    [first.oldStart, first.oldCount, first.newStart, first.newCount],
    [1, 3, 1, 3],
  );
  assert.equal(first.rows[0].line, undefined);
  assert.equal(first.rows[0].text, "@@ -1,3 +1,3 @@");
  assert.deepEqual(first.rows.map((row) => row.line), [undefined, 1, undefined, 2, 3]);

  assert.deepEqual(
    [second.oldStart, second.oldCount, second.newStart, second.newCount],
    [10, 2, 10, 3],
  );
  assert.deepEqual(second.rows.map((row) => row.line), [undefined, 10, 11, 12, undefined]);
  assert.equal(second.rows.at(-1)?.text, "\\ No newline at end of file");
});

test("parsePatch: a hunk lists the old lines it removes and the new lines it adds, not its context", () => {
  const patch = [
    "diff --git a/a.ts b/a.ts",
    "--- a/a.ts",
    "+++ b/a.ts",
    "@@ -4,5 +4,5 @@",
    " four",
    "-five",
    "-six",
    "+FIVE",
    " seven",
    "+inserted",
    " eight",
    "-nine",
    "",
  ].join("\n");
  const [hunk] = parsePatch(patch)[0].hunks;
  assert.deepEqual(hunk.removed, [5, 6, 9]);
  assert.deepEqual(hunk.added, [5, 7]);
});

test("parsePatch: a no-newline marker does not move the line numbers that follow it", () => {
  const patch = [
    "diff --git a/a.ts b/a.ts",
    "--- a/a.ts",
    "+++ b/a.ts",
    "@@ -1,2 +1,3 @@",
    " one",
    "-two",
    "\\ No newline at end of file",
    "+TWO",
    "\\ No newline at end of file",
    "+three",
    "",
  ].join("\n");
  const [hunk] = parsePatch(patch)[0].hunks;
  assert.deepEqual(hunk.removed, [2]);
  assert.deepEqual(hunk.added, [2, 3]);
});

test("parsePatch: hunk header without counts means count 1", () => {
  const patch = [
    "diff --git a/x.ts b/x.ts",
    "index 1111111..2222222 100644",
    "--- a/x.ts",
    "+++ b/x.ts",
    "@@ -1 +1 @@",
    "-a",
    "+b",
    "",
  ].join("\n");
  const [file] = parsePatch(patch);
  assert.equal(file.hunks.length, 1);
  const [hunk] = file.hunks;
  assert.deepEqual(
    [hunk.oldStart, hunk.oldCount, hunk.newStart, hunk.newCount],
    [1, 1, 1, 1],
  );
  assert.deepEqual(hunk.rows.map((row) => row.line), [undefined, undefined, 1]);
});

test("parsePatch: added file has file from +++ and no oldFile", () => {
  const patch = [
    "diff --git a/new.ts b/new.ts",
    "new file mode 100644",
    "index 0000000..1234567",
    "--- /dev/null",
    "+++ b/new.ts",
    "@@ -0,0 +1,2 @@",
    "+export const a = 1;",
    "+export const b = 2;",
    "",
  ].join("\n");
  const [file] = parsePatch(patch);
  assert.equal(file.file, "new.ts");
  assert.equal(file.oldFile, undefined);
  assert.equal(file.hunks.length, 1);
  assert.deepEqual(file.hunks[0].rows.map((row) => row.line), [undefined, 1, 2]);
});

test("parsePatch: deleted file takes its name from the diff --git line", () => {
  const patch = [
    "diff --git a/old.ts b/old.ts",
    "deleted file mode 100644",
    "index 1234567..0000000",
    "--- a/old.ts",
    "+++ /dev/null",
    "@@ -1,2 +0,0 @@",
    "-a",
    "-b",
    "",
  ].join("\n");
  const [file] = parsePatch(patch);
  assert.equal(file.file, "old.ts");
  assert.equal(file.oldFile, undefined);
  assert.equal(file.hunks.length, 1);
  assert.deepEqual(file.hunks[0].rows.map((row) => row.line), [undefined, undefined, undefined]);
});

test("parsePatch: pure rename has no hunks", () => {
  const patch = [
    "diff --git a/a.ts b/b.ts",
    "similarity index 100%",
    "rename from a.ts",
    "rename to b.ts",
    "",
  ].join("\n");
  const files = parsePatch(patch);
  assert.equal(files.length, 1);
  assert.equal(files[0].file, "b.ts");
  assert.equal(files[0].oldFile, "a.ts");
  assert.equal(files[0].hunks.length, 0);
});

test("parsePatch: binary file is marked binary", () => {
  const patch = [
    "diff --git a/img.png b/img.png",
    "index 1234567..89abcde 100644",
    "Binary files a/img.png and b/img.png differ",
    "",
  ].join("\n");
  const [file] = parsePatch(patch);
  assert.equal(file.file, "img.png");
  assert.equal(file.binary, true);
  assert.equal(file.hunks.length, 0);
});

test("parsePatch: path with a space and no ---/+++ lines", () => {
  const patch = [
    "diff --git a/my file.ts b/my file.ts",
    "old mode 100644",
    "new mode 100755",
    "",
  ].join("\n");
  const [file] = parsePatch(patch);
  assert.equal(file.file, "my file.ts");
  assert.equal(file.oldFile, undefined);
});

test("parsePatch: quoted path with octal escapes is unquoted", () => {
  const patch = [
    "diff --git \"a/caf\\303\\251.ts\" \"b/caf\\303\\251.ts\"",
    "old mode 100644",
    "new mode 100755",
    "",
  ].join("\n");
  const [file] = parsePatch(patch);
  assert.equal(file.file, "café.ts");
  assert.equal(file.oldFile, undefined);
});

test("conflictRegions: two blocks with base section and separator", () => {
  const text = [
    "top",
    "<<<<<<< HEAD",
    "ours",
    "||||||| base",
    "orig",
    "=======",
    "theirs",
    ">>>>>>> branch",
    "middle",
    "<<<<<<< HEAD",
    "x",
    "=======",
    "y",
    ">>>>>>> branch",
    "",
  ].join("\n");
  assert.deepEqual(conflictRegions(text), [
    { start: 2, end: 8, markers: [2, 4, 6, 8] },
    { start: 10, end: 14, markers: [10, 12, 14] },
  ]);
});

test("conflictRegions: unclosed block runs to the last line", () => {
  const text = ["a", "<<<<<<< HEAD", "b", "c"].join("\n");
  assert.deepEqual(conflictRegions(text), [{ start: 2, end: 4, markers: [2] }]);
});

test("conflictRegions: a marker is exactly the marker size long, then a space or the line's end", () => {
  const text = ["<<<<<<< literal", "x", ">>>>>>> literal", "<<<<<<<<<< HEAD", "a", "==========", "b", ">>>>>>>>>> other", "<<<<<<<<<<<< too long", ""].join("\n");
  assert.deepEqual(conflictRegions(text, { markerSize: 10 }), [{ start: 4, end: 8, markers: [4, 6, 8] }]);
  assert.deepEqual(conflictRegions(text), [{ start: 1, end: 3, markers: [1, 3] }]);
  const short = ["<<<<< HEAD", "a", "=====", "b", ">>>>> other"].join("\n");
  assert.deepEqual(conflictRegions(short, { markerSize: 5 }), [{ start: 1, end: 5, markers: [1, 3, 5] }]);
  assert.deepEqual(conflictRegions(short), []);
});

test("conflictRegions: a marker line may end in CR, as in a CRLF file", () => {
  const text = ["a", "<<<<<<<\r", "x", "=======\r", "y", ">>>>>>>\r", ""].join("\n");
  assert.deepEqual(conflictRegions(text), [{ start: 2, end: 6, markers: [2, 4, 6] }]);
});

test("conflictRegions: no markers gives no regions", () => {
  assert.deepEqual(conflictRegions("plain\ntext\n"), []);
});

test("parsePatch: a path with a space loses the tab git ends its ---/+++ lines with", () => {
  const text = ["diff --git a/my file.txt b/my file.txt", "index 1..2 100644", "--- a/my file.txt\t", "+++ b/my file.txt\t", "@@ -1 +1 @@", "-a", "+b", ""].join("\n");
  const [patch] = parsePatch(text);
  assert.equal(patch.file, "my file.txt");
  assert.equal(patch.oldFile, undefined);
});

test("parsePatch: an empty new file has no hunks and status added", () => {
  const [patch] = parsePatch(["diff --git a/empty.txt b/empty.txt", "new file mode 100644", "index 0000000..e69de29", ""].join("\n"));
  assert.deepEqual(patch, { file: "empty.txt", binary: false, status: "added", hunks: [] });
});

test("parsePatch: a quoted path keeps a character outside the BMP whole", () => {
  const [patch] = parsePatch(['diff --git "a/x\\"🎉.txt" "b/x\\"🎉.txt"', "new file mode 100644", ""].join("\n"));
  assert.equal(patch.file, 'x"🎉.txt');
});
