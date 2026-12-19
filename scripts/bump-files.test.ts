import { test } from "node:test";
import assert from "node:assert/strict";
import { bumpProblems, extractBumps } from "./bump-files.ts";

test("a bump file's frontmatter gives each package and level, quoted or not", () => {
  assert.deepEqual(extractBumps("---\n\"sarhad\": minor\nother: 'patch'\n  indented: minor\n---\n\nText.\n"), [
    { name: "sarhad", level: "minor" },
    { name: "other", level: "patch" },
    { name: "indented", level: "minor" },
  ]);
});

test("an empty bump file and bumpy's $ keys give no bumps", () => {
  assert.deepEqual(extractBumps("---\n---\n"), []);
  assert.deepEqual(extractBumps("---\n$cascade: none\n---\n"), []);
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
  assert.match(bumpProblems("---\n\tsarhad: major\n---\n", "sarhad")[0] ?? "", /major/);
});
