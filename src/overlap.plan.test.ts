import assert from "node:assert/strict";
import { parseScopes } from "./scopes.ts";
import { scopeFindings } from "./overlap.ts";
import { test } from "node:test";

interface FindingsOptions {
  tracked: string[];
}

function findings(files: Record<string, string>, options: FindingsOptions) {
  const parsed = parseScopes(files);
  if (!parsed.ok) assert.fail(parsed.message);
  return scopeFindings({ scopes: parsed.scopes, files: options.tracked });
}

test("sarhad#101: a backslash exact path in a missing folder gets the same WARN as its forward-slash twin", () => {
  const twin = findings({ "p.yaml": "src/nwe/new.ts: {edit: [foo]}\n" }, { tracked: ["src/a.ts"] });
  assert.deepEqual(twin, [{ level: "WARN", glob: "src/nwe/new.ts", agents: ["p"], message: "p's glob src/nwe/new.ts matches no tracked file" }]);
  const got = findings({ "p.yaml": "src\\nwe\\new.ts: {edit: [foo]}\n" }, { tracked: ["src/a.ts"] });
  assert.equal(got.length, 1);
  assert.equal(got[0].level, "WARN");
  assert.equal(got[0].agents[0], "p");
  assert.match(got[0].message, /matches no tracked file/);
});

test("sarhad#67: an exact path naming an existing tracked directory gets the WARN 'matches no tracked file'", () => {
  const got = findings({ "agent1.yaml": "src/lib: any\n" }, { tracked: ["src/lib/b.txt"] });
  assert.deepEqual(got, [{ level: "WARN", glob: "src/lib", agents: ["agent1"], message: "agent1's glob src/lib matches no tracked file" }]);
});

test("sarhad#58: two scopes on one exact path in a folder with no tracked files give an ERROR for the pair", () => {
  const got = findings(
    { "alpha.yaml": "lib/new/feature.ts: {edit: [run]}\n", "beta.yaml": "lib/new/feature.ts: {edit: [run]}\n" },
    { tracked: ["src/a.ts"] },
  );
  assert.ok(
    got.some((f) => f.level === "ERROR" && f.file === "lib/new/feature.ts" && f.message === "alpha and beta both edit run"),
    JSON.stringify(got),
  );
});

test("sarhad#196: an exact path in a folder with no tracked files, also matched by another agent's glob, gives an ERROR for the pair", () => {
  const got = findings(
    { "p.yaml": "lib/new/feature.ts: any\n", "q.yaml": "lib/new/*.ts: {edit: [run]}\n" },
    { tracked: ["src/a.ts"] },
  );
  assert.ok(
    got.some((f) => f.level === "ERROR" && f.file === "lib/new/feature.ts" && f.message === "p's any scope overlaps q's"),
    JSON.stringify(got),
  );
});
