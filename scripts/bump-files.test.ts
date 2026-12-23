import { test } from "node:test";
import assert from "node:assert/strict";
import { bumpProblems, extractBumps } from "./bump-files.ts";

test("a bump file's frontmatter gives each package and level, quoted or not", () => {
  assert.deepEqual(extractBumps("---\n\"sarhad\": minor\nother: 'patch'\n# a comment\n---\n\nText.\n"), [
    { name: "sarhad", level: "minor" },
    { name: "other", level: "patch" },
  ]);
});

test("an empty bump file and bumpy's $ keys give no bumps", () => {
  assert.deepEqual(extractBumps("---\n---\n"), []);
  assert.deepEqual(extractBumps("---\n$cascade: none\n---\n"), []);
});

test("an empty bump file passes", () => {
  assert.deepEqual(bumpProblems("---\n---\n", "sarhad"), []);
});

test("a major is read even when the closing fence is indented", () => {
  assert.match(bumpProblems("---\n  sarhad: major\n  ---\n\nBreaking.\n", "sarhad")[0] ?? "", /major/);
});

test("a major on the line after its key is read", () => {
  assert.match(bumpProblems("---\nsarhad:\n  major\n---\n\nBreaking.\n", "sarhad")[0] ?? "", /major/);
});

test("a major written as a flow map or an explicit key is read", () => {
  for (const source of ["---\nsarhad: {bump: major}\n---\n", "---\n{\"sarhad\": major}\n---\n", "---\n? sarhad\n: major\n---\n"]) {
    assert.match(bumpProblems(source, "sarhad")[0] ?? "", /major/, source);
  }
});

test("an object entry's bump is the level; its cascade names are not packages", () => {
  assert.deepEqual(bumpProblems("---\nsarhad:\n  bump: minor\n  cascade:\n    other: patch\n---\n\nText.\n", "sarhad"), []);
});

test("a frontmatter bumpy cannot read is a problem, not a silent pass", () => {
  for (const source of [
    "Just text.\n",
    "---\nsarhad: patch\n",
    "---\nsarhad: [\n---\n",
    "---\nsarhad: huge\n---\n",
    "---\nsarhad: {changes: minor}\n---\n",
    "---\n\tsarhad: major\n---\n",
    "---\r\nsarhad: patch\r\n---\r\n",
  ]) {
    assert.ok(bumpProblems(source, "sarhad").length > 0, JSON.stringify(source));
  }
});

test("a patch or minor for this package has no problem", () => {
  assert.deepEqual(bumpProblems("---\nsarhad: patch\n---\n", "sarhad"), []);
  assert.deepEqual(bumpProblems("---\n\"sarhad\": minor\n---\n", "sarhad"), []);
});

test("a misspelt package name is a problem, since bumpy would ignore it", () => {
  assert.equal(bumpProblems("---\nsarhadd: patch\n---\n", "sarhad").length, 1);
});

test("a major is a problem", () => {
  assert.match(bumpProblems("---\nsarhad: major\n---\n", "sarhad")[0] ?? "", /major/);
});

test("an indented major is a problem too, since bumpy still plans it", () => {
  assert.match(bumpProblems("---\n  sarhad: major\n---\n", "sarhad")[0] ?? "", /major/);
});
