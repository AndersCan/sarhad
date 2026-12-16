// A wildcard child glob inside a wildcard parent glob is wrongly reported as outside.
import assert from "node:assert/strict";
import { test } from "node:test";
import { outsideGlobs } from "./grant.ts";
import { parseScopes } from "../scopes.ts";

function scopesOf(files: Record<string, string>) {
  const parsed = parseScopes(files);
  if (!parsed.ok) assert.fail(parsed.message);
  return parsed.scopes;
}

function outside(child: string, files: Record<string, string>): string[] {
  const scopes = scopesOf(files);
  return outsideGlobs(child, { agents: Object.keys(files).map((name) => name.replace(/\.ya?ml$/, "")), scopes });
}

test("a child wildcard glob src/a* under a parent src/* scope is granted", () => {
  assert.deepEqual(outside("a.b", { "a.yaml": "src/*: any\n", "a.b.yaml": "src/a*: any\n" }), []);
});

test("a child glob src/*.ts under a parent src/* scope is granted", () => {
  assert.deepEqual(outside("a.b", { "a.yaml": "src/*: any\n", "a.b.yaml": "src/*.ts: {}\n" }), []);
});

test("a child glob in a deeper folder src/x/*.ts stays outside a parent src/* scope", () => {
  assert.deepEqual(outside("a.b", { "a.yaml": "src/*: any\n", "a.b.yaml": "src/x/*.ts: any\n" }), ["src/x/*.ts"]);
});

test("a child wildcard glob in another folder lib/a* stays outside a parent src/* scope", () => {
  assert.deepEqual(outside("a.b", { "a.yaml": "src/*: any\n", "a.b.yaml": "lib/a*: any\n" }), ["lib/a*"]);
});

test("a child ** glob stays outside a parent src/* scope", () => {
  assert.deepEqual(outside("a.b", { "a.yaml": "src/*: any\n", "a.b.yaml": "src/**: any\n" }), ["src/**"]);
});

test("a child glob src/ab* under a parent src/a* scope is granted", () => {
  assert.deepEqual(outside("a.b", { "a.yaml": "src/a*: any\n", "a.b.yaml": "src/ab*: any\n" }), []);
});

test("a child glob src/a? under a parent src/a* scope is granted", () => {
  assert.deepEqual(outside("a.b", { "a.yaml": "src/a*: any\n", "a.b.yaml": "src/a?: any\n" }), []);
});

test("a child glob src/a* under a parent src/a? scope stays outside", () => {
  assert.deepEqual(outside("a.b", { "a.yaml": "src/a?: any\n", "a.b.yaml": "src/a*: any\n" }), ["src/a*"]);
});

test("a child glob src/*a under a parent src/a* scope stays outside", () => {
  assert.deepEqual(outside("a.b", { "a.yaml": "src/a*: any\n", "a.b.yaml": "src/*a: any\n" }), ["src/*a"]);
});

test("a child glob src/b* under a parent src/a* scope stays outside", () => {
  assert.deepEqual(outside("a.b", { "a.yaml": "src/a*: any\n", "a.b.yaml": "src/b*: any\n" }), ["src/b*"]);
});

test("a child glob src/a* under a parent src/a*.ts scope stays outside", () => {
  assert.deepEqual(outside("a.b", { "a.yaml": "src/a*.ts: any\n", "a.b.yaml": "src/a*: any\n" }), ["src/a*"]);
});
