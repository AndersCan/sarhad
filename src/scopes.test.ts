import { claims, grantsSomething, parseScopes } from "./scopes.ts";
import assert from "node:assert/strict";
import { diffChanges } from "./diff.ts";
import { test } from "node:test";

const RUN = "export function run() {\n  return 1;\n}\n";

function scopesOf(files: Record<string, string>) {
  const parsed = parseScopes(files);
  assert.equal(parsed.ok, true);
  return parsed.ok ? parsed.scopes : [];
}

test("sarhad#94: alpha.yaml beside alpha.yml is refused, naming both files", () => {
  const parsed = parseScopes({ "alpha.yaml": "src/a.ts: any\n", "alpha.yml": "src/b.ts: any\n" });
  assert.deepEqual(parsed, { ok: false, message: ".scopes/alpha.yaml and .scopes/alpha.yml both name agent alpha; keep one file per agent" });
});

test("a YAML error in an earlier file is reported before the duplicate, as on main", () => {
  const parsed = parseScopes({ "a.yaml": "src/a.ts: [\n", "a.yml": "src/a.ts: any\n" });
  assert.equal(parsed.ok, false);
  assert.match(parsed.ok ? "" : parsed.message, /^\.scopes\/a\.yaml: /);
});

test("sarhad#94: two agents' files with other names are not duplicates", () => {
  assert.equal(parseScopes({ "alpha.yaml": "src/a.ts: any\n", "beta.yml": "src/b.ts: any\n" }).ok, true);
});

test("a move inside one edit-list scope is claimed by that agent (sarhad#110)", async () => {
  const [move] = await diffChanges([{ file: "src/c.ts", oldFile: "src/b.ts", before: RUN, after: RUN }]);
  assert.deepEqual(claims(move, scopesOf({ "alpha.yaml": "src/**:\n  edit: [run]\n" })).agents, ["alpha"]);
});

test("a move inside a scope whose edit list omits the entity is claimed by no agent", async () => {
  const [move] = await diffChanges([{ file: "src/c.ts", oldFile: "src/b.ts", before: RUN, after: RUN }]);
  const verdict = claims(move, scopesOf({ "alpha.yaml": "src/**:\n  edit: [other]\n" }));
  assert.deepEqual(verdict.agents, []);
  assert.equal(verdict.why, "run not in alpha's edit list");
});

test("a move out of an any scope into an unscoped path is claimed by no agent (sarhad#26)", async () => {
  const [move] = await diffChanges([{ file: "src/stray.ts", oldFile: "src/b.ts", before: RUN, after: RUN }]);
  assert.deepEqual(claims(move, scopesOf({ "alpha.yaml": "src/b.ts: any\n" })).agents, []);
});

test("a move inside one any scope is claimed by that agent", async () => {
  const [move] = await diffChanges([{ file: "src/c.ts", oldFile: "src/b.ts", before: RUN, after: RUN }]);
  assert.deepEqual(claims(move, scopesOf({ "alpha.yaml": "src/**: any\n" })).agents, ["alpha"]);
});

test("a whole-file move inside an edit-list scope is claimed by that agent", async () => {
  const [move] = await diffChanges([{ file: "src/c.txt", oldFile: "src/b.txt", before: "hello\n", after: "hello\n" }]);
  assert.equal(move.path, "<file>");
  assert.deepEqual(claims(move, scopesOf({ "alpha.yaml": "src/**:\n  edit: [other]\n" })).agents, ["alpha"]);
});

test("a move that also renames, from a scope listing only the old name, is claimed by no agent", async () => {
  const renamed = RUN.replace("run", "go");
  const changes = await diffChanges([
    { file: "src/b.ts", before: RUN, after: null },
    { file: "src/c.ts", before: null, after: renamed },
  ]);
  const [move] = changes.filter((c) => c.type === "moved");
  assert.equal(move.top, "go");
  assert.deepEqual(claims(move, scopesOf({ "alpha.yaml": "src/**:\n  edit: [run]\n" })).agents, []);
});

test("a move into a scope from outside it is not claimed by that scope alone", async () => {
  const [move] = await diffChanges([{ file: "src/c.ts", oldFile: "lib/b.ts", before: RUN, after: RUN }]);
  assert.deepEqual(claims(move, scopesOf({ "alpha.yaml": "src/**: any\n" })).agents, []);
});

test("a scope with a value, an add right or edit names grants something", () => {
  for (const text of ["src/a.ts: any\n", "src/a.ts: append\n", "src/a.ts:\n  add: true\n", "src/a.ts:\n  edit: [run]\n"]) {
    assert.deepEqual(scopesOf({ "alpha.yaml": text }).map(grantsSomething), [true], text);
  }
});

test("a scope with no value, an empty mapping or an empty edit list grants nothing", () => {
  for (const text of ["src/a.ts:\n", "src/a.ts: {}\n", "src/a.ts:\n  edit: []\n", "src/a.ts:\n  add: false\n"]) {
    assert.deepEqual(scopesOf({ "alpha.yaml": text }).map(grantsSomething), [false], text);
  }
});

const TWO = "export function total() {\n  return 1;\n}\n";

async function addedTop(name: string) {
  const changes = await diffChanges([{ file: "src/cart.ts", before: TWO, after: `${TWO}function ${name}() {\n  return 2;\n}\n` }]);
  const added = changes.find((change) => change.path === name);
  assert.ok(added, `an added ${name}`);
  return added;
}

test("add patterns: a new name goes to the agent whose add pattern is its longest start, add: true counting as the empty start", async () => {
  const scopes = scopesOf({
    "a.yaml": "src/cart.ts: {edit: [total], add: true}\n",
    "b.yaml": "src/cart.ts: {add: [\"tot*\"]}\n",
    "c.yaml": "src/cart.ts: {add: [\"totalTax*\", \"sum*\"]}\n",
  });
  assert.deepEqual(claims(await addedTop("helper"), scopes).agents, ["a"]);
  assert.deepEqual(claims(await addedTop("totalOf"), scopes).agents, ["b"]);
  assert.deepEqual(claims(await addedTop("totalTaxRate"), scopes).agents, ["c"]);
  assert.deepEqual(claims(await addedTop("sumAll"), scopes).agents, ["c"]);
});

test("add patterns: a new name no pattern starts is CREEP, saying it matches none of the agent's add patterns", async () => {
  const verdict = claims(await addedTop("helper"), scopesOf({ "b.yaml": "src/cart.ts: {edit: [total], add: [\"total*\"]}\n" }));
  assert.deepEqual(verdict, { agents: [], why: "helper matches none of b's add patterns" });
});

test("add patterns: an add value that is neither a boolean nor patterns is refused", () => {
  const parsed = parseScopes({ "b.yaml": "src/cart.ts: {add: \"a b\"}\n" });
  assert.deepEqual(parsed, { ok: false, message: 'scope "src/cart.ts" in .scopes/b.yaml: add pattern "a b" must be a name or a name start followed by one * (such as "total" or "total*")' });
});
