import assert from "node:assert/strict";
import { test } from "node:test";
import { entriesOf, sourceOf } from "./entries.ts";

/** A file check over a fixed list of paths relative to the package folder. */
function filesIn(paths: string[]): (path: string) => boolean {
  const known = new Set(paths);
  return (path) => known.has(path);
}

test("entriesOf gives one entry per `.`-key of exports, with its id from the package name", () => {
  const entries = entriesOf({ name: "hono", exports: { ".": "./dist/index.js", "./ssg": "./dist/ssg.js" } });
  assert.deepEqual(entries.map((entry) => entry.id), ["hono", "hono/ssg"]);
  assert.deepEqual(entries.map((entry) => entry.subpath), [".", "./ssg"]);
});

test("entriesOf reads exports without `.`-keys as the single `.` entry", () => {
  const entries = entriesOf({ name: "tiny", exports: { import: "./dist/index.js", types: "./dist/index.d.ts" } });
  assert.deepEqual(entries.map((entry) => [entry.id, entry.subpath]), [["tiny", "."]]);
  assert.deepEqual(entries[0].targets, ["./dist/index.js", "./dist/index.d.ts"]);
});

test("entriesOf reads types, typings, module and main when there is no exports field", () => {
  const entries = entriesOf({ name: "old", main: "lib/index.js", types: "lib/index.d.ts" });
  assert.deepEqual(entries.map((entry) => entry.id), ["old"]);
  assert.deepEqual(entries[0].targets, ["lib/index.d.ts", "lib/index.js"]);
});

test("entriesOf drops an entry whose targets are not JS or TS files", () => {
  const entries = entriesOf({ name: "pkg", exports: { ".": "./dist/index.js", "./style": "./dist/style.css" } });
  assert.deepEqual(entries.map((entry) => entry.id), ["pkg"]);
});

test("entriesOf flags a subpath with `*` as a pattern", () => {
  const entries = entriesOf({ name: "pkg", exports: { "./*": "./dist/*.js" } });
  assert.equal(entries[0].pattern, true);
});

test("entriesOf ignores fields other than the entry-point ones", () => {
  const manifest = { name: "pkg", exports: { ".": "./dist/index.js" }, scripts: { main: "./x.js" }, bin: "./bin.js" };
  const entries = entriesOf(manifest);
  assert.deepEqual(entries.map((entry) => entry.targets), [["./dist/index.js"]]);
});

test("entriesOf gives an empty id for a package with no name, and no entries for none", () => {
  assert.deepEqual(entriesOf({ main: "index.js" }).map((entry) => entry.id), [""]);
  assert.deepEqual(entriesOf({ name: "pkg" }), []);
});

test("sourceOf returns the target itself when it is an existing non-declaration TypeScript file", () => {
  assert.equal(sourceOf("./src/index.ts", { isFile: filesIn(["src/index.ts"]) }), "src/index.ts");
});

test("sourceOf does not take a declaration file as its own source", () => {
  assert.equal(sourceOf("./index.d.ts", { isFile: filesIn(["index.d.ts"]) }), undefined);
});

test("sourceOf maps a built JS file to its TypeScript source under src/", () => {
  assert.equal(sourceOf("./dist/helper/index.js", { isFile: filesIn(["src/helper/index.ts"]) }), "src/helper/index.ts");
});

test("sourceOf drops leading folders one at a time until a TypeScript file matches", () => {
  const isFile = filesIn(["src/helper/ssg/index.ts"]);
  assert.equal(sourceOf("./dist/types/helper/ssg/index.d.ts", { isFile }), "src/helper/ssg/index.ts");
});

test("sourceOf tries each TypeScript extension for the mapped path", () => {
  assert.equal(sourceOf("./dist/view.js", { isFile: filesIn(["view.tsx"]) }), "view.tsx");
});

test("sourceOf gives undefined for a target outside the package folder", () => {
  assert.equal(sourceOf("../shared/index.js", { isFile: filesIn(["../shared/index.ts"]) }), undefined);
  assert.equal(sourceOf("/abs/index.js", { isFile: filesIn(["abs/index.ts"]) }), undefined);
});

test("sourceOf gives undefined when no TypeScript file matches", () => {
  assert.equal(sourceOf("./dist/index.js", { isFile: filesIn(["dist/index.js"]) }), undefined);
});
