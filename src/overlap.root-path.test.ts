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

test("a root-level path that typos a tracked root file is a WARN, not a planned file", () => {
  const got = findings({ "alpha.yaml": "a.tsx: any\n" }, { tracked: ["a.ts"] });
  assert.equal(got.length, 1);
  assert.equal(got[0].level, "WARN");
  assert.match(got[0].message, /matches no tracked file/);
});
