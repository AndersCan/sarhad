import { test } from "node:test";
import assert from "node:assert/strict";
import type { Change, ChangeType } from "../diff.ts";
import type { Entity } from "../entities.ts";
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
  assert.deepEqual(parsed.policy.mid, { globs: [], patterns: [], exclusions: [] });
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

test("parseTierPolicy: a ! glob is kept apart from the plain globs, in any order", () => {
  const parsed = parseTierPolicy("high:\n  paths: [\"!**/*.test.ts\", \"**/*.ts\"]\n", { fileName: "tiers.yml" });
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.deepEqual(parsed.policy.high.globs, ["**/*.ts"]);
  assert.equal(parsed.policy.high.patterns.length, 1);
  assert.equal(parsed.policy.high.exclusions.length, 1);
});

test("parseTierPolicy: refuses a tier whose paths are all ! globs", () => {
  const parsed = parseTierPolicy("low:\n  paths: [\"!**/*.md\"]\n", { fileName: "tiers.yml" });
  assert.equal(parsed.ok, false);
  if (parsed.ok) return;
  assert.match(parsed.message, /^tiers\.yml: low: /);
  assert.match(parsed.message, /only ! globs, so it matches nothing/);
});

test("parseTierPolicy: refuses a ! with no glob after it", () => {
  const parsed = parseTierPolicy("high:\n  paths: [\"**/*.ts\", \"!\"]\n", { fileName: "tiers.yml" });
  assert.equal(parsed.ok, false);
  if (parsed.ok) return;
  assert.match(parsed.message, /^tiers\.yml: high: glob "!": /);
});

test("parseTierPolicy: refuses a ! before a glued ** glob", () => {
  const parsed = parseTierPolicy("high:\n  paths: [\"**/*.ts\", \"!src/a**/x.ts\"]\n", { fileName: "tiers.yml" });
  assert.equal(parsed.ok, false);
  if (parsed.ok) return;
  assert.match(parsed.message, /glob "!src\/a\*\*\/x\.ts": \*\* must be a whole path segment/);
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

test("tierOf: a ! glob takes a path out of its tier, and the reason names the plain glob", () => {
  const policy = policyWith("high", ["!**/*.test.ts", "**/*.ts"]);
  const source = tierOf({ file: "src/a.ts", changes: [change({ type: "cosmetic" })] }, { policy });
  assert.deepEqual(source, { tier: "high", why: "path matches **/*.ts" });
  const tested = tierOf({ file: "src/a.test.ts", changes: [change({ type: "cosmetic", file: "src/a.test.ts" })] }, { policy });
  assert.deepEqual(tested, { tier: "low", why: "formatting or comments only" });
});

test("tierOf: a path a tier's ! glob takes away goes to the next tier that names it", () => {
  const parsed = parseTierPolicy([
    "high:",
    "  paths: [\"**/*.ts\", \"!**/*.test.ts\"]",
    "mid:",
    "  paths: [\"**/*.contract.test.ts\"]",
    "low:",
    "  paths: [\"**/*.test.ts\", \"!**/*.contract.test.ts\"]",
    "",
  ].join("\n"), { fileName: "tiers.yml" });
  assert.ok(parsed.ok);
  const { policy } = parsed;
  function tiered(file: string) {
    return tierOf({ file, changes: [] }, { policy });
  }
  assert.deepEqual(tiered("src/a.ts"), { tier: "high", why: "path matches **/*.ts" });
  assert.deepEqual(tiered("src/a.test.ts"), { tier: "low", why: "path matches **/*.test.ts" });
  assert.deepEqual(tiered("src/a.contract.test.ts"), { tier: "mid", why: "path matches **/*.contract.test.ts" });
});

test("tierOf: an exported modified entity with a changed header is high", () => {
  const result = tierOf({ file: "src/a.ts", changes: [change({ type: "modified", exported: true, headerChanged: true })] }, { policy: EMPTY_POLICY });
  assert.equal(result.tier, "high");
});

test("tierOf: an exported deleted entity is high", () => {
  const result = tierOf({ file: "src/a.ts", changes: [change({ type: "deleted", exported: true })] }, { policy: EMPTY_POLICY });
  assert.equal(result.tier, "high");
  assert.equal(result.why, "f: exported, deleted");
});

test("tierOf: an exported added entity is high", () => {
  const result = tierOf({ file: "src/a.ts", changes: [change({ type: "added", exported: true, path: "internalHelper", name: "internalHelper" })] }, { policy: EMPTY_POLICY });
  assert.equal(result.tier, "high");
  assert.equal(result.why, "internalHelper: exported, new");
});

test("tierOf: an exported modified entity names the declaration change in its reason", () => {
  const result = tierOf({ file: "src/a.ts", changes: [change({ type: "modified", exported: true, headerChanged: true, path: "f" })] }, { policy: EMPTY_POLICY });
  assert.equal(result.why, "f: exported, declaration changed");
});

test("tierOf: an unexported added entity is mid", () => {
  const result = tierOf({ file: "src/a.ts", changes: [change({ type: "added", exported: false })] }, { policy: EMPTY_POLICY });
  assert.equal(result.tier, "mid");
});

function topLevel(text: string): Entity {
  return { path: "<top-level>", name: "<top-level>", kind: "module", parent: null, exported: false, text, startLine: 1, endLine: 1,
    tokens: text, shape: text, header: "", suppressions: [] };
}

interface ReExportChangeOptions {
  after: string;
}

function reExportChange(before: string | undefined, options: ReExportChangeOptions): Change {
  return change({ file: "src/index.ts", path: "<top-level>", name: "<top-level>", top: "<top-level>", kind: "module", type: "modified",
    before: before === undefined ? undefined : topLevel(before), after: topLevel(options.after) });
}

test("tierOf: a re-export that adds a name is high", () => {
  const result = tierOf({ file: "src/index.ts", changes: [reExportChange("export { a } from './lib'\n", { after: "export { a, internalHelper } from './lib'\n" })] }, { policy: EMPTY_POLICY });
  assert.equal(result.tier, "high");
  assert.equal(result.why, "src/index.ts: re-exports added");
});

test("tierOf: a new export * from line is high", () => {
  const result = tierOf({ file: "src/index.ts", changes: [reExportChange("export { a } from './lib'\n", { after: "export { a } from './lib'\nexport * from './extra'\n" })] }, { policy: EMPTY_POLICY });
  assert.equal(result.tier, "high");
});

test("tierOf: a re-export that drops a name is high", () => {
  const result = tierOf({ file: "src/index.ts", changes: [reExportChange("export { a, b } from './lib'\n", { after: "export { a } from './lib'\n" })] }, { policy: EMPTY_POLICY });
  assert.equal(result.tier, "high");
  assert.equal(result.why, "src/index.ts: re-exports removed");
});

test("tierOf: a new type-only re-export is high", () => {
  const result = tierOf({ file: "src/index.ts", changes: [reExportChange("export { a } from './lib'\n", { after: "export { a } from './lib'\nexport type { B } from './lib'\n" })] }, { policy: EMPTY_POLICY });
  assert.equal(result.tier, "high");
});

test("tierOf: a reordered re-export is mid", () => {
  const result = tierOf({ file: "src/index.ts", changes: [reExportChange("export { a, b } from './lib'\n", { after: "export { b, a } from './lib'\n" })] }, { policy: EMPTY_POLICY });
  assert.equal(result.tier, "mid");
});

test("tierOf: an unchanged re-export in a changed top-level block is mid", () => {
  const result = tierOf({ file: "src/index.ts", changes: [reExportChange("import x from 'y'\nexport { a } from './lib'\n", { after: "import z from 'y'\nexport { a } from './lib'\n" })] }, { policy: EMPTY_POLICY });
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
