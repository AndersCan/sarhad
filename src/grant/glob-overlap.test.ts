import assert from "node:assert/strict";
import { test } from "node:test";
import { globsOverlap } from "./glob-overlap.ts";

test("literal globs overlap only when equal", () => {
  assert.equal(globsOverlap("src/a.ts", "src/a.ts"), true);
  assert.equal(globsOverlap("src/a.ts", "src/b.ts"), false);
  assert.equal(globsOverlap("src/a.ts", "src/a.ts/x"), false);
});

test("a wildcard glob overlaps the literal paths it matches", () => {
  assert.equal(globsOverlap("src/*.ts", "src/ab.ts"), true);
  assert.equal(globsOverlap("src/*.ts", "src/ab.js"), false);
  assert.equal(globsOverlap("src/a?.ts", "src/abc.ts"), false);
  assert.equal(globsOverlap("src/a?.ts", "src/ab.ts"), true);
});

test("two wildcard globs overlap when their prefixes and suffixes are compatible", () => {
  assert.equal(globsOverlap("src/a*", "src/*.ts"), true);
  assert.equal(globsOverlap("src/a*", "src/b*"), false);
  assert.equal(globsOverlap("src/*.ts", "src/*.js"), false);
  assert.equal(globsOverlap("src/b*", "src/bc*"), true);
});

test("a wildcard does not cross a directory separator", () => {
  assert.equal(globsOverlap("src/*", "src/x/y.ts"), false);
  assert.equal(globsOverlap("src/*", "src/*/y.ts"), false);
});

test("globs with different segment counts do not overlap without **", () => {
  assert.equal(globsOverlap("src/*", "src/a/b"), false);
});

test("** overlaps anything, conservatively", () => {
  assert.equal(globsOverlap("src/**", "lib/x.ts"), true);
  assert.equal(globsOverlap("**", "a*"), true);
});
