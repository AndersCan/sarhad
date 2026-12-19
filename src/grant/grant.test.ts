import assert from "node:assert/strict";
import { test } from "node:test";
import { nestFindings, outsideGlobs } from "./grant.ts";
import { claims, parseScopes } from "../scopes.ts";
import type { Change } from "../diff.ts";

function scopesOf(files: Record<string, string>) {
  const parsed = parseScopes(files);
  if (!parsed.ok) assert.fail(parsed.message);
  return parsed.scopes;
}

function outside(child: string, files: Record<string, string>): string[] {
  const scopes = scopesOf(files);
  return outsideGlobs(child, { agents: Object.keys(files).map((name) => name.replace(/\.ya?ml$/, "")), scopes });
}

test("a child glob inside a parent ** scope is granted", () => {
  assert.deepEqual(outside("a.b", { "a.yaml": "src/**: any\n", "a.b.yaml": "src/x/*.ts: {edit: [f]}\n" }), []);
});

test("a child append inside a parent edit-and-add scope is granted, a child edit name outside it is not", () => {
  const files = { "a.yaml": "src/a.ts: {edit: [x], add: true}\n" };
  assert.deepEqual(outside("a.b", { ...files, "a.b.yaml": "src/a.ts: {edit: [x, y]}\n" }), ["src/a.ts"]);
  assert.deepEqual(outside("a.b", { ...files, "a.b.yaml": "src/a.ts: append\n" }), []);
});

test("a child add needs the parent's add; append alone does not grant it", () => {
  const files = { "a.yaml": "src/a.ts: append\n" };
  assert.deepEqual(outside("a.b", { ...files, "a.b.yaml": "src/a.ts: {add: true}\n" }), ["src/a.ts"]);
  assert.deepEqual(outside("a.b", { ...files, "a.b.yaml": "src/a.ts: append\n" }), []);
});

test("a child glob matches only the parent globs it lies inside", () => {
  const files = { "a.yaml": "src/*.ts: any\n", "a.b.yaml": "src/b.ts: any\nsrc/x/b.ts: any\nsrc/b*.ts: any\ndocs/c.md:\n" };
  assert.deepEqual(outside("a.b", files), ["src/x/b.ts", "src/b*.ts", "docs/c.md"]);
});

test("a child edit list is granted only by one parent scope, never by the union of parent scopes", () => {
  const files = { "a.yaml": "src/**: {edit: [run]}\nsrc/a.ts: {edit: [stop], add: true}\n", "a.b.yaml": "src/a.ts: {edit: [run, stop], add: true}\n" };
  assert.deepEqual(outside("a.b", files), ["src/a.ts"]);
  assert.deepEqual(outside("a.b", { ...files, "a.b.yaml": "src/a.ts: {edit: [stop], add: true}\n" }), []);
  assert.deepEqual(outside("a.b", { ...files, "a.b.yaml": "src/**: any\n" }), ["src/**"]);
});

test("a child with no granting value is outside when no parent glob covers it", () => {
  assert.deepEqual(outside("a.b", { "a.yaml": "src/**: any\n", "a.b.yaml": "docs/c.md:\n" }), ["docs/c.md"]);
  assert.deepEqual(outside("a.b", { "a.yaml": "src/**: any\n", "a.b.yaml": "src/c.md:\n" }), []);
});

test("an empty parent scope file grants nothing: every granting child glob is outside", () => {
  assert.deepEqual(outside("a.b", { "a.yaml": "", "a.b.yaml": "src/**: any\n" }), ["src/**"]);
});

test("a top-level agent, or one whose parent has no scope file, has no outside globs", () => {
  const scopes = scopesOf({ "a.b.yaml": "src/b.ts: any\n" });
  assert.deepEqual(outsideGlobs("a", { agents: ["a"], scopes }), []);
  assert.deepEqual(outsideGlobs("a.b", { agents: ["a.b"], scopes }), []);
});

test("nestFindings reports a child glob that reaches outside its parent", () => {
  const files = { "a.yaml": "src/**: {edit: [x]}\n", "a.b.yaml": "src/b.ts: any\n" };
  const scopes = scopesOf(files);
  assert.deepEqual(nestFindings({ agents: ["a", "a.b"], scopes }), [
    { level: "ERROR", agents: ["a.b", "a"], message: "a.b reaches outside a: src/b.ts" },
  ]);
});

test("nestFindings reports a missing parent scope file through the name check, and nothing for a flat pair", () => {
  const scopes = scopesOf({ "a.b.yaml": "src/b.ts: any\n", "alpha.yaml": "src/**: any\n", "beta.yaml": "src/**: any\n" });
  assert.deepEqual(nestFindings({ agents: ["a.b"], scopes }), [
    { level: "ERROR", agents: ["a.b", "a"], message: "a.b's parent a has no scope file" },
  ]);
  assert.deepEqual(nestFindings({ agents: ["alpha", "beta"], scopes }), []);
});

test("nestFindings reports an empty parent scope file's outside glob", () => {
  const scopes = scopesOf({ "a.yaml": "", "a.b.yaml": "src/**: any\n" });
  assert.deepEqual(nestFindings({ agents: ["a", "a.b"], scopes }), [
    { level: "ERROR", agents: ["a.b", "a"], message: "a.b reaches outside a: src/**" },
  ]);
});

// A rule-less glob grants nothing, yet it still matches the file, so a child's such glob outside its parent is reported by outsideGlobs.
test("a child's rule-less glob outside its parent reaches outside", () => {
  const files = { "a.yaml": "src/a.ts: any\n", "a.b.yaml": "secret/key.ts:\n" };
  const parsed = parseScopes(files);
  assert.ok(parsed.ok);
  const topLevel: Change = {
    file: "secret/key.ts", path: "<top-level>", name: "", top: "<top-level>", kind: "", type: "modified",
    exported: false, headerChanged: false, line: 1, fileCreated: false, newSuppressions: [], linesAdded: 0, linesRemoved: 0,
  };
  const parentClaims = claims(topLevel, parsed.scopes.filter((scope) => scope.agent === "a")).agents;
  const childClaims = claims(topLevel, parsed.scopes.filter((scope) => scope.agent === "a.b")).agents;
  assert.deepEqual([parentClaims, childClaims], [[], []]);
  assert.deepEqual(outsideGlobs("a.b", { agents: ["a", "a.b"], scopes: parsed.scopes }), ["secret/key.ts"]);
});

test("a parent ** glob grants any child glob, wildcard included, through the ** branch alone", () => {
  assert.deepEqual(outside("a.b", { "a.yaml": "\"**\": any\n", "a.b.yaml": "src/x/*.ts: {edit: [f]}\n" }), []);
});

test("a wildcard child glob equal to a parent glob is granted by equality", () => {
  assert.deepEqual(outside("a.b", { "a.yaml": "src/b*.ts: any\n", "a.b.yaml": "src/b*.ts: any\n" }), []);
});

test("add patterns: a child pattern needs a parent add, append or a pattern it starts with", () => {
  assert.deepEqual(outside("a.b", { "a.yaml": "src/a.ts: {add: true}\n", "a.b.yaml": "src/a.ts: {add: [\"total*\"]}\n" }), []);
  assert.deepEqual(outside("a.b", { "a.yaml": "src/a.ts: {add: [\"tot*\"]}\n", "a.b.yaml": "src/a.ts: {add: [\"total*\"]}\n" }), []);
  assert.deepEqual(outside("a.b", { "a.yaml": "src/a.ts: {add: [\"total*\"]}\n", "a.b.yaml": "src/a.ts: {add: [\"tot*\"]}\n" }), ["src/a.ts"]);
  assert.deepEqual(outside("a.b", { "a.yaml": "src/a.ts: {add: [\"total*\"]}\n", "a.b.yaml": "src/a.ts: {add: true}\n" }), ["src/a.ts"]);
});

const NEW_NAME: Change = {
  type: "added", file: "src/a.ts", path: "fooBarX", name: "fooBarX", top: "fooBarX", kind: "variable",
  exported: true, headerChanged: false, line: 4, fileCreated: false, newSuppressions: [], linesAdded: 1, linesRemoved: 0,
};

test("a wildcard child glob whose rival wildcard owns a longer add prefix reaches outside the parent", () => {
  const files = {
    "a.yaml": 'src/**: {add: ["total*"]}\n',
    "a.b.yaml": 'src/a*: {add: ["totalX*"]}\n',
    "c.yaml": 'src/*.ts: {add: ["totalX*"]}\n',
  };
  const errors = nestFindings({ agents: ["a", "a.b", "c"], scopes: scopesOf(files) }).filter((finding) => finding.level === "ERROR");
  assert.deepEqual(errors.map((finding) => finding.message), ["a.b reaches outside a: src/a*"]);
});

test("a child add pattern that takes names a sibling of its parent owns reaches outside the parent", () => {
  const files = {
    "p.yaml": "src/a.ts: { edit: [], add: true }\n",
    "s.yaml": 'src/a.ts: { edit: [foo], add: ["foo*"] }\n',
    "p.c.yaml": 'src/a.ts: { add: ["fooBar*"] }\n',
  };
  const scopes = scopesOf(files);
  // Before nesting, fooBarX is s's (foo* is longer than add: true): p may not add it.
  assert.deepEqual(claims(NEW_NAME, scopes.filter((scope) => scope.agent !== "p.c")).agents, ["s"]);
  // So a child of p must not be granted fooBar*, which takes fooBarX from s.
  const errors = nestFindings({ agents: ["p", "s", "p.c"], scopes }).filter((finding) => finding.level === "ERROR");
  assert.equal(errors.length, 1, `child p.c claims ${JSON.stringify(claims(NEW_NAME, scopes.filter((scope) => scope.agent !== "p")).agents)} yet no ERROR`);
});
