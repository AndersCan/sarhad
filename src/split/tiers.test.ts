import { test } from "node:test";
import assert from "node:assert/strict";
import type { Change, ChangeType } from "../diff.ts";
import { EMPTY_POLICY, parseTierPolicy, tierOf, type TierPolicy } from "./tiers.ts";

function change(overrides: Partial<Change> & { type: ChangeType }): Change {
  return {
    file: "src/a.ts", path: "f", name: "f", top: "f", kind: "function",
    exported: false, headerChanged: false, line: 1, fileCreated: false,
    newSuppressions: [], linesAdded: 1, linesRemoved: 1,
    ...overrides,
  };
}

function policyWith(tier: "high" | "mid" | "low", globs: string[]): TierPolicy {
  const parsed = parseTierPolicy(`${tier}:\n  paths: [${globs.map((glob) => JSON.stringify(glob)).join(", ")}]\n`, { fileName: "tiers.yml" });
  assert.ok(parsed.ok);
  return parsed.policy;
}

test("parseTierPolicy: empty text gives every tier with no globs and no note", () => {
  const parsed = parseTierPolicy("", { fileName: "tiers.yml" });
  assert.deepEqual(parsed, { ok: true, policy: EMPTY_POLICY });
});

test("parseTierPolicy: a full policy parses and the note is trimmed", () => {
  const text = [
    "high:",
    "  paths: [src/api/**, src/auth/*.ts]",
    "  note: \"  Check the public API.  \"",
    "low:",
    "  paths: [docs/**]",
    "",
  ].join("\n");
  const parsed = parseTierPolicy(text, { fileName: "tiers.yml" });
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.deepEqual(parsed.policy.high.globs, ["src/api/**", "src/auth/*.ts"]);
  assert.equal(parsed.policy.high.note, "Check the public API.");
  assert.equal(parsed.policy.high.patterns.length, 2);
  assert.deepEqual(parsed.policy.low.globs, ["docs/**"]);
  assert.equal(parsed.policy.low.note, undefined);
  assert.deepEqual(parsed.policy.mid, { globs: [], patterns: [] });
});

test("parseTierPolicy: refuses an unknown tier and names the file", () => {
  const parsed = parseTierPolicy("urgent:\n  note: now\n", { fileName: "tiers.yml" });
  assert.equal(parsed.ok, false);
  if (parsed.ok) return;
  assert.match(parsed.message, /^tiers\.yml: /);
  assert.match(parsed.message, /unknown tier "urgent"/);
});

test("parseTierPolicy: refuses an unknown key inside a tier", () => {
  const parsed = parseTierPolicy("high: { path: [x] }\n", { fileName: "tiers.yml" });
  assert.equal(parsed.ok, false);
  if (parsed.ok) return;
  assert.match(parsed.message, /^tiers\.yml: /);
  assert.match(parsed.message, /unknown key "path"/);
});

test("parseTierPolicy: refuses paths that are not a list", () => {
  const parsed = parseTierPolicy("high:\n  paths: src/a.ts\n", { fileName: "tiers.yml" });
  assert.equal(parsed.ok, false);
  if (parsed.ok) return;
  assert.match(parsed.message, /^tiers\.yml: /);
  assert.match(parsed.message, /paths must be a list of globs/);
});

test("parseTierPolicy: refuses a note that is not text", () => {
  const parsed = parseTierPolicy("mid:\n  note: [1, 2]\n", { fileName: "tiers.yml" });
  assert.equal(parsed.ok, false);
  if (parsed.ok) return;
  assert.match(parsed.message, /^tiers\.yml: /);
  assert.match(parsed.message, /note must be text/);
});

test("parseTierPolicy: refuses a glued ** glob", () => {
  const parsed = parseTierPolicy("high:\n  paths: [src/a**/x.ts]\n", { fileName: "tiers.yml" });
  assert.equal(parsed.ok, false);
  if (parsed.ok) return;
  assert.match(parsed.message, /^tiers\.yml: /);
  assert.match(parsed.message, /\*\* must be a whole path segment/);
});

test("parseTierPolicy: refuses invalid YAML and names the file", () => {
  const parsed = parseTierPolicy("high: [\n  paths: x\n", { fileName: "tiers.yml" });
  assert.equal(parsed.ok, false);
  if (parsed.ok) return;
  assert.match(parsed.message, /^tiers\.yml: /);
});

test("tierOf: a high glob beats a cosmetic change", () => {
  const policy = policyWith("high", ["src/api/**"]);
  const result = tierOf({ file: "src/api/x.ts", changes: [change({ type: "cosmetic", file: "src/api/x.ts" })] }, { policy });
  assert.equal(result.tier, "high");
  assert.match(result.why, /src\/api\/\*\*/);
});

test("tierOf: a low glob beats an exported signature change", () => {
  const policy = policyWith("low", ["gen/**"]);
  const result = tierOf({
    file: "gen/x.ts",
    changes: [change({ type: "modified", file: "gen/x.ts", exported: true, headerChanged: true })],
  }, { policy });
  assert.equal(result.tier, "low");
});

test("tierOf: an exported modified entity with a changed header is high", () => {
  const result = tierOf({ file: "src/a.ts", changes: [change({ type: "modified", exported: true, headerChanged: true })] }, { policy: EMPTY_POLICY });
  assert.equal(result.tier, "high");
});

test("tierOf: an exported deleted entity is high", () => {
  const result = tierOf({ file: "src/a.ts", changes: [change({ type: "deleted", exported: true })] }, { policy: EMPTY_POLICY });
  assert.equal(result.tier, "high");
});

test("tierOf: an exported added entity is mid", () => {
  const result = tierOf({ file: "src/a.ts", changes: [change({ type: "added", exported: true })] }, { policy: EMPTY_POLICY });
  assert.equal(result.tier, "mid");
});

test("tierOf: a change that adds a suppression comment is high", () => {
  const result = tierOf({
    file: "src/a.ts",
    changes: [change({ type: "modified", newSuppressions: ["// @ts-ignore"] })],
  }, { policy: EMPTY_POLICY });
  assert.equal(result.tier, "high");
  assert.match(result.why, /new suppression/);
});

test("tierOf: only cosmetic changes are low", () => {
  const result = tierOf({ file: "src/a.ts", changes: [change({ type: "cosmetic" }), change({ type: "cosmetic", path: "g" })] }, { policy: EMPTY_POLICY });
  assert.equal(result.tier, "low");
  assert.equal(result.why, "formatting or comments only");
});

test("tierOf: no changes is low", () => {
  const result = tierOf({ file: "src/a.ts", changes: [] }, { policy: EMPTY_POLICY });
  assert.equal(result.tier, "low");
  assert.equal(result.why, "outside every entity");
});

test("tierOf: an unexported body change is mid", () => {
  const result = tierOf({ file: "src/a.ts", changes: [change({ type: "modified", exported: false })] }, { policy: EMPTY_POLICY });
  assert.equal(result.tier, "mid");
  assert.equal(result.why, "code changed");
});
