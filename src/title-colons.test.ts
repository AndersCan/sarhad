// A test title may hold a `::`, which also joins a container and its member in a path.
import { claims, parseScopes, type Scope } from "./scopes.ts";
import { type Change, diffChanges } from "./diff.ts";
import assert from "node:assert/strict";
import { test } from "node:test";

const FILE = "src/a.test.ts";

interface CaseOptions {
  value: number;
}

function caseOf(title: string, options: CaseOptions): string {
  return `test("${title}", () => { check(${options.value}); });\n`;
}

function scopesOf(entry: string): Scope[] {
  const parsed = parseScopes({ "alpha.yaml": `${FILE}: ${entry}\n` });
  if (!parsed.ok) assert.fail(parsed.message);
  return parsed.scopes;
}

interface AgentsOptions {
  /** The scope's rule for the file. */
  scope: string;
}

function agentsFor(change: Change, options: AgentsOptions): string[] {
  return claims(change, scopesOf(options.scope)).agents;
}

test("an edit of a test titled a::b is claimed by that whole name and not by the text before the ::", async () => {
  const [change] = await diffChanges([{ file: FILE, before: caseOf("a::b", { value: 1 }), after: caseOf("a::b", { value: 2 }) }]);
  assert.equal(change.top, "test a::b");
  assert.deepEqual(agentsFor(change, { scope: '{ edit: ["test a::b"] }' }), ["alpha"]);
  assert.deepEqual(agentsFor(change, { scope: '{ edit: ["test a::c"] }' }), []);
  assert.deepEqual(agentsFor(change, { scope: '{ edit: ["test a"] }' }), []);
});

test("a new test titled a::b needs add, as any new top-level entity does", async () => {
  const before = caseOf("old", { value: 1 });
  const changes = await diffChanges([{ file: FILE, before, after: before + caseOf("a::b", { value: 2 }) }]);
  const added = changes.find((change) => change.type === "added");
  if (added === undefined) assert.fail("no added row");
  assert.deepEqual(agentsFor(added, { scope: "{ add: true }" }), ["alpha"]);
  assert.deepEqual(agentsFor(added, { scope: '{ edit: ["test a::b"] }' }), []);
});

test("a new test titled a does not hide a new or edited test titled a::b", async () => {
  const before = caseOf("a::b", { value: 1 });
  const changes = await diffChanges([{ file: FILE, before, after: caseOf("a", { value: 5 }) + caseOf("a::b", { value: 2 }) + caseOf("a::c", { value: 3 }) }]);
  const named = changes.filter((change) => change.path !== "<top-level>");
  assert.deepEqual(named.map((change) => `${change.type} ${change.path}`), ["added test a", "modified test a::b", "added test a::c"]);
});

test("a moved test needs its whole name in the file it leaves", async () => {
  const text = caseOf("a::b", { value: 1 });
  const [change] = await diffChanges([{ file: FILE, before: text, after: null }, { file: "src/b.test.ts", before: null, after: text }]);
  assert.equal(change.type, "moved");
  const right = parseScopes({ "alpha.yaml": `${FILE}: { edit: ["test a::b"] }\nsrc/b.test.ts: any\n` });
  const cut = parseScopes({ "alpha.yaml": `${FILE}: { edit: ["test a"] }\nsrc/b.test.ts: any\n` });
  if (!right.ok || !cut.ok) assert.fail("the scopes do not parse");
  assert.deepEqual(claims(change, right.scopes).agents, ["alpha"]);
  assert.deepEqual(claims(change, cut.scopes).agents, []);
});

test("a function inside a test titled a::b is a member of that test", async () => {
  const before = 'test("a::b", () => { function helper() { return 1; } });\n';
  const changes = await diffChanges([{ file: FILE, before, after: before.replace("1", "2") }]);
  const helper = changes.find((change) => change.path === "test a::b::helper");
  assert.equal(helper?.top, "test a::b");
});

test("a member of a class still goes by its class", async () => {
  const before = "export class Foo { bar() { return 1; } }\n";
  const changes = await diffChanges([{ file: "src/a.ts", before, after: before.replace("1", "2") }]);
  assert.deepEqual(changes.map((change) => `${change.path} ${change.top}`), ["Foo Foo", "Foo::bar Foo"]);
});
