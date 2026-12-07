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

test("a file renamed with equal text is one moved row, not nothing", async () => {
  const changes = await diffChanges([{ file: "src/stray.ts", oldFile: "src/b.ts", before: RUN, after: RUN }]);
  assert.equal(changes.length, 1);
  assert.equal(changes[0].type, "moved");
  assert.equal(changes[0].file, "src/stray.ts");
  assert.equal(changes[0].oldFile, "src/b.ts");
  assert.equal(changes[0].oldPath, "run");
});

test("an unchanged entity in a file that was not renamed is no change", async () => {
  const changes = await diffChanges([{ file: "src/b.ts", before: RUN, after: RUN }]);
  assert.deepEqual(changes, []);
});

test("a renamed file outside the old file's scope is claimed by no agent", async () => {
  const [move] = await diffChanges([{ file: "src/stray.ts", oldFile: "src/b.ts", before: RUN, after: RUN }]);
  const verdict = claims(move, scopesOf({ "alpha.yaml": "src/b.ts: any\n" }));
  assert.deepEqual(verdict.agents, []);
});

test("an equal-text rename inside one agent's scope is claimed by that agent", async () => {
  const [move] = await diffChanges([{ file: "src/stray.ts", oldFile: "src/b.ts", before: RUN, after: RUN }]);
  const verdict = claims(move, scopesOf({ "alpha.yaml": "src/**: any\n" }));
  assert.deepEqual(verdict.agents, ["alpha"]);
});
