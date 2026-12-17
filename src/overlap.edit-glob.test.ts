import assert from "node:assert/strict";
import { claims, parseScopes } from "./scopes.ts";
import { diffChanges } from "./diff.ts";
import { scopeFindings } from "./overlap.ts";
import { test } from "node:test";

const tracked = ["src/a.ts"];

// One agent's scope on the one tracked file, so the only findings are the ones the edit names add.
function findingsFor(edit: string) {
  const parsed = parseScopes({ "alpha.yaml": `src/a.ts: {edit: ${edit}}\n` });
  if (!parsed.ok) assert.fail(parsed.message);
  return scopeFindings({ scopes: parsed.scopes, files: tracked });
}

function scopesFor(edit: string) {
  const parsed = parseScopes({ "alpha.yaml": `src/a.test.ts: {edit: ${edit}}\n` });
  if (!parsed.ok) assert.fail(parsed.message);
  return parsed.scopes;
}

function globWarning(name: string) {
  return {
    level: "WARN" as const,
    glob: "src/a.ts",
    agents: ["alpha"],
    message: `alpha's edit name "${name}" has a *; edit names are exact, not globs (a test case is "test <title>", or "describe <suite> > test <title>" inside a describe)`,
  };
}

test("an edit name with * adds exactly one WARN naming it", () => {
  const got = findingsFor(`["stageAll*", "run"]`);
  assert.deepEqual(got, [globWarning("stageAll*")]);
});

test("an edit list with no * adds no WARN", () => {
  const got = findingsFor(`["run"]`);
  assert.deepEqual(got, []);
});

test("each starred edit name gets its own WARN, in name order", () => {
  const got = findingsFor(`["stageAll*", "run", "commit*"]`);
  assert.deepEqual(got, [globWarning("stageAll*"), globWarning("commit*")]);
});

test("a duplicated starred edit name gets one WARN", () => {
  const got = findingsFor(`["stageAll*", "stageAll*"]`);
  assert.deepEqual(got, [globWarning("stageAll*")]);
});

test("a test title with * is an exact name, so it gets no WARN", () => {
  const got = findingsFor(`["test 2 * 3 is 6"]`);
  assert.deepEqual(got, []);
});

test("a describe-scoped test title with * is an exact name, so it gets no WARN", () => {
  const got = findingsFor(`["describe s > test a*b"]`);
  assert.deepEqual(got, []);
});

test("an exact edit name for a test whose title has a * is honoured by claims, so it gets no WARN", async () => {
  const before = `test("2 * 3 is 6", () => { assert(1); });\n`;
  const after = `test("2 * 3 is 6", () => { assert(2); });\n`;
  const changes = await diffChanges([{ file: "src/a.test.ts", before, after }]);
  const edit = changes.find((c) => c.path !== "<top-level>");
  assert.ok(edit);
  assert.equal(edit.top, "test 2 * 3 is 6");
  const scopes = scopesFor(`["test 2 * 3 is 6"]`);
  assert.deepEqual(claims(edit, scopes).agents, ["alpha"]);
  assert.deepEqual(scopeFindings({ scopes, files: ["src/a.test.ts"] }), []);
});
