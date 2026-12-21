import { claims, parseScopes } from "./scopes.ts";
import assert from "node:assert/strict";
import { diffChanges } from "./diff.ts";
import { test } from "node:test";

const RUN = "export function run() {\n  return 1;\n}\n";

function scopesOf(files: Record<string, string>) {
  const parsed = parseScopes(files);
  assert.equal(parsed.ok, true);
  return parsed.ok ? parsed.scopes : [];
}

test("a file renamed with equal text is one moved row, not nothing", async () => {
  const changes = await diffChanges([{ file: "src/stray.ts", oldFile: "src/b.ts", before: RUN, after: RUN }]);
  assert.equal(changes.length, 1);
  assert.equal(changes[0].type, "moved");
  assert.equal(changes[0].file, "src/stray.ts");
  assert.equal(changes[0].oldFile, "src/b.ts");
  assert.equal(changes[0].oldPath, "run");
});

test("an unchanged entity in a file that was not renamed is no change", async () => {
  const changes = await diffChanges([{ file: "src/b.ts", before: RUN, after: RUN }]);
  assert.deepEqual(changes, []);
});

test("an unchanged entity whose oldFile is its own file is no change", async () => {
  const changes = await diffChanges([{ file: "src/b.ts", oldFile: "src/b.ts", before: RUN, after: RUN }]);
  assert.deepEqual(changes, []);
});

const CLASS = "export class A {\n  m() {\n    return 1;\n  }\n}\n";

test("a moved class is one moved row, its members are not repeated", async () => {
  const changes = await diffChanges([{ file: "src/stray.ts", oldFile: "src/b.ts", before: CLASS, after: CLASS }]);
  assert.equal(changes.length, 1);
  assert.equal(changes[0].path, "A");
  assert.equal(changes[0].type, "moved");
});

test("an added class is one added row, its members are not repeated", async () => {
  const changes = await diffChanges([{ file: "src/b.ts", before: RUN, after: `${RUN}${CLASS}` }]);
  assert.deepEqual(changes.map((c) => [c.type, c.path]), [["added", "A"]]);
});

test("a deleted class is one deleted row, its members are not repeated", async () => {
  const changes = await diffChanges([{ file: "src/b.ts", before: `${RUN}${CLASS}`, after: RUN }]);
  assert.deepEqual(changes.map((c) => [c.type, c.path]), [["deleted", "A"]]);
});

test("a moved file with two top-level entities gives one moved row each, no member rows", async () => {
  const two = `${RUN}${CLASS}`;
  const changes = await diffChanges([{ file: "src/stray.ts", oldFile: "src/b.ts", before: two, after: two }]);
  assert.deepEqual(changes.map((c) => [c.type, c.path]), [["moved", "run"], ["moved", "A"]]);
});

test("a renamed file outside the old file's scope is claimed by no agent", async () => {
  const [move] = await diffChanges([{ file: "src/stray.ts", oldFile: "src/b.ts", before: RUN, after: RUN }]);
  const verdict = claims(move, scopesOf({ "alpha.yaml": "src/b.ts: any\n" }));
  assert.deepEqual(verdict.agents, []);
});

test("an equal-text rename inside one agent's scope is claimed by that agent", async () => {
  const [move] = await diffChanges([{ file: "src/stray.ts", oldFile: "src/b.ts", before: RUN, after: RUN }]);
  const verdict = claims(move, scopesOf({ "alpha.yaml": "src/**: any\n" }));
  assert.deepEqual(verdict.agents, ["alpha"]);
});

const TWO_ENDS = "export function f(): number {\n  return 1;\n}\n\nexport const last = 42;\n";

test("removing only the final newline makes the entity on the last line cosmetic", async () => {
  const changes = await diffChanges([{ file: "src/m.ts", before: TWO_ENDS, after: TWO_ENDS.replace(/\n$/, "") }]);
  assert.deepEqual(changes.map((change) => [change.path, change.type]), [["last", "cosmetic"]]);
});

test("adding only the final newline makes the entity on the last line cosmetic", async () => {
  const changes = await diffChanges([{ file: "src/m.ts", before: TWO_ENDS.replace(/\n$/, ""), after: TWO_ENDS }]);
  assert.deepEqual(changes.map((change) => [change.path, change.type]), [["last", "cosmetic"]]);
});

test("a final-newline change whose last line ends no entity names nothing", async () => {
  const text = "export const x = 1;\n\n// trailing comment\n";
  const changes = await diffChanges([{ file: "src/m.ts", before: text, after: text.replace(/\n$/, "") }]);
  assert.deepEqual(changes, []);
});

test("an unchanged entity on the last line is not named when another entity changes", async () => {
  const changes = await diffChanges([{ file: "src/m.ts", before: TWO_ENDS, after: TWO_ENDS.replace("return 1", "return 2") }]);
  assert.deepEqual(changes.map((change) => [change.path, change.type]), [["f", "modified"]]);
});

test("a comment-only file moved is one whole-file moved row", async () => {
  const note = "// a note\n";
  const changes = await diffChanges([{ file: "lib/note.ts", oldFile: "src/note.ts", before: note, after: note }]);
  assert.equal(changes.length, 1);
  assert.equal(changes[0].type, "moved");
  assert.equal(changes[0].path, "<file>");
  assert.equal(changes[0].oldPath, "<file>");
  assert.equal(changes[0].oldFile, "src/note.ts");
});

test("a comment-only file edited in place with no old name is one whole-file change", async () => {
  const changes = await diffChanges([{ file: "src/note.ts", before: "// a note\n", after: "// a new note\n" }]);
  assert.deepEqual(changes.map((c) => [c.path, c.type]), [["<file>", "modified"]]);
});

test("sarhad#1828: a comment line appended outside every entity is a whole-file change, and no scope claims it", async () => {
  const changes = await diffChanges([{ file: "src/b.ts", before: RUN, after: `${RUN}// trailing note\n` }]);
  assert.deepEqual(changes.map((c) => [c.path, c.type]), [["<file>", "modified"]]);
  assert.deepEqual(claims(changes[0], scopesOf({ "alpha.yaml": "src/other.ts: any\n" })).agents, []);
  assert.deepEqual(claims(changes[0], scopesOf({ "alpha.yaml": "src/**:\n  edit: [run]\n" })).agents, ["alpha"]);
});

test("sarhad#1828: a blank line outside every entity is no change", async () => {
  const changes = await diffChanges([{ file: "src/b.ts", before: RUN, after: `${RUN}\n` }]);
  assert.deepEqual(changes, []);
});

test("sarhad#1828: a comment inside an entity is that entity's change only, no whole-file change", async () => {
  const after = "export function run() {\n  // note\n  return 1;\n}\n";
  const changes = await diffChanges([{ file: "src/b.ts", before: RUN, after }]);
  assert.deepEqual(changes.map((c) => c.path), ["run"]);
});

test("a comment-only file with no before text is no moved row", async () => {
  const changes = await diffChanges([{ file: "lib/note.ts", oldFile: "src/note.ts", before: null, after: "// a note\n" }]);
  assert.deepEqual(changes, []);
});

test("a moved file whose new text has no entities but old text did is deleted, not moved", async () => {
  const changes = await diffChanges([{ file: "lib/b.ts", oldFile: "src/b.ts", before: RUN, after: "// gone\n" }]);
  assert.equal(changes.length, 1);
  assert.equal(changes[0].type, "deleted");
  assert.equal(changes[0].path, "run");
});

interface FillerRange { fromLine: number; toLine: number }

function fillerLines(range: FillerRange): string[] {
  return Array.from({ length: range.toLine - range.fromLine + 1 }, (_, index) => {
    const lineNumber = range.fromLine + index;
    return `// filler ${lineNumber}`;
  });
}

test("sarhad#1828: a 2100-line file edited at its ends has no whole-file row for an unchanged banner in the middle", async () => {
  const head = ["export function a() {", "  return 1;", "}", ...fillerLines({ fromLine: 4, toLine: 999 }), "// banner", ...fillerLines({ fromLine: 1001, toLine: 2097 })];
  const tail = ["export function b() {", "  return 2;", "}"];
  const before = [...head, ...tail].join("\n") + "\n";
  const after = before.replace("  return 1;", "  return 11;").replace("  return 2;", "  return 22;");
  const changes = await diffChanges([{ file: "src/big.ts", before, after }]);
  assert.deepEqual(changes.map((c) => [c.path, c.type]), [["a", "modified"], ["b", "modified"]]);
});

test("sarhad#1828: a moved file with entities and an uncovered comment appended is only its moved entity", async () => {
  const changes = await diffChanges([{ file: "src/b.ts", oldFile: "src/old.ts", before: RUN, after: `${RUN}// trailing note\n` }]);
  assert.deepEqual(changes.map((c) => [c.path, c.type]), [["run", "moved"]]);
});

test("sarhad#1828: a comment between top-level statements, inside the top-level range, is a whole-file change", async () => {
  const before = `console.log("a");\n// note\n${RUN}console.log("b");\n`;
  const after = `console.log("a");\n// note edited\n${RUN}console.log("b");\n`;
  const changes = await diffChanges([{ file: "src/b.ts", before, after }]);
  assert.deepEqual(changes.map((c) => [c.path, c.type]), [["<file>", "modified"]]);
});

test("sarhad#1828: a scope on the file that grants nothing does not claim an uncovered change", async () => {
  const changes = await diffChanges([{ file: "src/b.ts", before: RUN, after: `${RUN}// trailing note\n` }]);
  assert.deepEqual(claims(changes[0], scopesOf({ "alpha.yaml": "src/b.ts: { edit: [] }\n" })).agents, []);
});
