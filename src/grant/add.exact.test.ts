import assert from "node:assert/strict";
import { test } from "node:test";
import { diffChanges } from "../diff.ts";
import { scopeFindings } from "../overlap.ts";
import { claims, parseScopes } from "../scopes.ts";
import { parseAdd } from "./add.ts";
import { type HintRow, planHints } from "./plan-hint.ts";

const parseOptions = { glob: "src/cart.ts", fileName: "a.yaml" };
const BASE = "export function run() {\n  return 1;\n}\n";

interface CreepRowOptions {
  path: string;
  suspect: string;
}

function creepRow(file: string, options: CreepRowOptions): HintRow {
  const { path, suspect } = options;
  return {
    file, path, name: path, top: path, kind: "function", type: "modified", exported: true, headerChanged: false,
    line: 1, fileCreated: false, newSuppressions: [], linesAdded: 1, linesRemoved: 0, agents: [], creep: true, why: "", suspect,
  };
}

function scopesOf(files: Record<string, string>) {
  const parsed = parseScopes(files);
  assert.equal(parsed.ok, true, parsed.ok ? undefined : parsed.message);
  return parsed.ok ? parsed.scopes : [];
}

interface AddedToOptions {
  base?: string;
}

async function addedTo(name: string, addedOptions: AddedToOptions = {}) {
  const base = addedOptions.base ?? BASE;
  const changes = await diffChanges([{ file: "src/cart.ts", before: base, after: `${base}function ${name}() {\n  return 2;\n}\n` }]);
  const added = changes.find((change) => change.path === name);
  assert.ok(added, `an added ${name}`);
  return added;
}

test("an exact name in an add list parses to addNames, not a prefix", () => {
  assert.deepEqual(parseAdd(["stageAll"], parseOptions), { ok: true, add: false, addNames: ["stageAll"] });
});

test("a repeated exact name is kept once", () => {
  assert.deepEqual(parseAdd(["stageAll", "stageAll"], parseOptions), { ok: true, add: false, addNames: ["stageAll"] });
});

test("an exact name beside a pattern parses to both addNames and addPrefixes", () => {
  assert.deepEqual(parseAdd(["stageAll", "total*"], parseOptions), { ok: true, add: false, addNames: ["stageAll"], addPrefixes: ["total"] });
});

test("a string add of one exact name parses the same as a one-item list", () => {
  assert.deepEqual(parseAdd("stageAll", parseOptions), { ok: true, add: false, addNames: ["stageAll"] });
});

test("a pattern-only add list has no addNames key", () => {
  assert.deepEqual(parseAdd(["total*"], parseOptions), { ok: true, add: false, addPrefixes: ["total"] });
});

test("an add item with a space is still refused, now with the name-or-start message", () => {
  assert.deepEqual(parseAdd(["a b"], parseOptions), {
    ok: false,
    message: 'scope "src/cart.ts" in .scopes/a.yaml: add pattern "a b" must be a name or a name start followed by one * (such as "total" or "total*")',
  });
});

test("an add item with a star inside is still refused, now with the name-or-start message", () => {
  assert.deepEqual(parseAdd(["a*b"], parseOptions), {
    ok: false,
    message: 'scope "src/cart.ts" in .scopes/a.yaml: add pattern "a*b" must be a name or a name start followed by one * (such as "total" or "total*")',
  });
});

test("a bare star add item is still refused, now with the name-or-start message", () => {
  assert.deepEqual(parseAdd(["*"], parseOptions), {
    ok: false,
    message: 'scope "src/cart.ts" in .scopes/a.yaml: add pattern "*" must be a name or a name start followed by one * (such as "total" or "total*")',
  });
});

test("an add item naming a member, or a placeholder, is refused with the name-or-start message", () => {
  assert.deepEqual(parseAdd(["Box::grow"], parseOptions), {
    ok: false,
    message: 'scope "src/cart.ts" in .scopes/a.yaml: add pattern "Box::grow" must be a name or a name start followed by one * (such as "total" or "total*")',
  });
  assert.deepEqual(parseAdd(["<file>"], parseOptions), {
    ok: false,
    message: 'scope "src/cart.ts" in .scopes/a.yaml: add pattern "<file>" must be a name or a name start followed by one * (such as "total" or "total*")',
  });
});

test("an exact add name in a scope file parses without refusal", () => {
  assert.equal(parseScopes({ "a.yaml": "src/cart.ts: {add: [stageAll]}\n" }).ok, true);
});

test("an exact new name goes to the agent that lists it", async () => {
  const scopes = scopesOf({ "a.yaml": "src/cart.ts: {add: [stageAll]}\n" });
  assert.deepEqual(claims(await addedTo("stageAll"), scopes).agents, ["a"]);
});

test("an exact new name does not go to an agent that lists only a longer name", async () => {
  const scopes = scopesOf({ "a.yaml": "src/cart.ts: {add: [stageAllX]}\n" });
  assert.deepEqual(claims(await addedTo("stageAll"), scopes), { agents: [], why: "stageAll matches none of a's add patterns" });
});

test("an exact name does not claim the longer creep name stageAllX", async () => {
  const scopes = scopesOf({ "a.yaml": "src/cart.ts: {add: [stageAll]}\n" });
  assert.deepEqual(claims(await addedTo("stageAllX"), scopes), { agents: [], why: "stageAllX matches none of a's add patterns" });
});

test("an exact name outranks another agent's prefix for the same name", async () => {
  const scopes = scopesOf({
    "a.yaml": "src/cart.ts: {add: [total]}\n",
    "b.yaml": "src/cart.ts: {add: [\"total*\"]}\n",
  });
  assert.deepEqual(claims(await addedTo("total"), scopes).agents, ["a"]);
});

test("two agents that each add the same exact name on one file WARN that both may add here", () => {
  const parsed = parseScopes({ "a.yaml": "src/cart.ts: {add: [total]}\n", "b.yaml": "src/cart.ts: {add: [total]}\n" });
  assert.equal(parsed.ok, true, parsed.ok ? undefined : parsed.message);
  if (!parsed.ok) return;
  assert.deepEqual(scopeFindings({ scopes: parsed.scopes, files: ["src/cart.ts"] }), [
    { level: "WARN", file: "src/cart.ts", agents: ["a", "b"], message: "a and b may both add here; new names may collide" },
  ]);
});

test("an exact name and a prefix that starts it do not WARN, since the exact name outranks the prefix", () => {
  const parsed = parseScopes({ "a.yaml": "src/cart.ts: {add: [total]}\n", "b.yaml": "src/cart.ts: {add: [\"tot*\"]}\n" });
  assert.equal(parsed.ok, true, parsed.ok ? undefined : parsed.message);
  if (!parsed.ok) return;
  assert.deepEqual(scopeFindings({ scopes: parsed.scopes, files: ["src/cart.ts"] }), []);
});

test("an exact name that no other agent's prefix starts is clean, no WARN", () => {
  const parsed = parseScopes({ "a.yaml": "src/cart.ts: {add: [stageAll]}\n", "b.yaml": "src/cart.ts: {add: [\"total*\"]}\n" });
  assert.equal(parsed.ok, true, parsed.ok ? undefined : parsed.message);
  if (!parsed.ok) return;
  assert.deepEqual(scopeFindings({ scopes: parsed.scopes, files: ["src/cart.ts"] }), []);
});

test("a set hint on a rule with an exact add name keeps that name in the entry", () => {
  const files = { "fill-cart.yaml": '"src/cart.ts": { edit: [total], add: ["stageAll"] }' };
  const parsed = parseScopes(files);
  if (!parsed.ok) assert.fail(parsed.message);
  const hints = planHints([creepRow("src/cart.ts", { path: "Line", suspect: "fill-cart" })], { scopes: parsed.scopes, scopeFiles: Object.keys(files), containers: [] });
  assert.equal(hints.length, 1);
  assert.equal(hints[0]?.action, "set");
  assert.ok(hints[0]?.entry.includes("stageAll"), `entry drops the exact add name: ${hints[0]?.entry}`);
});
