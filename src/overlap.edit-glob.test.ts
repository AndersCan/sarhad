import assert from "node:assert/strict";
import { parseScopes } from "./scopes.ts";
import { scopeFindings } from "./overlap.ts";
import { test } from "node:test";

const tracked = ["src/a.ts"];

// One agent's scope on the one tracked file, so the only findings are the ones the edit names add.
function findingsFor(edit: string) {
  const parsed = parseScopes({ "alpha.yaml": `src/a.ts: {edit: ${edit}}\n` });
  if (!parsed.ok) assert.fail(parsed.message);
  return scopeFindings({ scopes: parsed.scopes, files: tracked });
}

function globWarning(name: string) {
  return {
    level: "WARN" as const,
    glob: "src/a.ts",
    agents: ["alpha"],
    message: `alpha's edit name "${name}" has a *; edit names are exact, not globs (a test case is "test <title>")`,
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
