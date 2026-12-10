import { claims, parseScopes } from "./scopes.ts";
import assert from "node:assert/strict";
import { diffChanges } from "./diff.ts";
import { test } from "node:test";

const RUN = "export function run() {\n  return 1;\n}\n";

function scopesOf(files: Record<string, string>) {
  const parsed = parseScopes(files);
  assert.equal(parsed.ok, true);
  return parsed.ok ? parsed.scopes : [];
}

test("a move inside one edit-list scope is claimed by that agent (sarhad#110)", async () => {
  const [move] = await diffChanges([{ file: "src/c.ts", oldFile: "src/b.ts", before: RUN, after: RUN }]);
  assert.deepEqual(claims(move, scopesOf({ "alpha.yaml": "src/**:\n  edit: [run]\n" })).agents, ["alpha"]);
});

test("a move inside a scope whose edit list omits the entity is claimed by no agent", async () => {
  const [move] = await diffChanges([{ file: "src/c.ts", oldFile: "src/b.ts", before: RUN, after: RUN }]);
  assert.deepEqual(claims(move, scopesOf({ "alpha.yaml": "src/**:\n  edit: [other]\n" })).agents, []);
});

test("a move out of an any scope into an unscoped path is claimed by no agent (sarhad#26)", async () => {
  const [move] = await diffChanges([{ file: "src/stray.ts", oldFile: "src/b.ts", before: RUN, after: RUN }]);
  assert.deepEqual(claims(move, scopesOf({ "alpha.yaml": "src/b.ts: any\n" })).agents, []);
});

test("a move into a scope from outside it is not claimed by that scope alone", async () => {
  const [move] = await diffChanges([{ file: "src/c.ts", oldFile: "lib/b.ts", before: RUN, after: RUN }]);
  assert.deepEqual(claims(move, scopesOf({ "alpha.yaml": "src/**: any\n" })).agents, []);
});
