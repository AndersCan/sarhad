import assert from "node:assert/strict";
import { parseScopes } from "./scopes.ts";
import { scopeFindings } from "./overlap.ts";
import { test } from "node:test";

const files = ["src/cart.ts", "src/lib/a.ts", "README.md"];
const agent = "alpha";

// The glob is a quoted YAML key: a leading `*` or `**` would otherwise parse as an alias.
function findingsFor(glob: string) {
  const parsed = parseScopes({ [`${agent}.yaml`]: `${JSON.stringify(glob)}: {edit: [run]}\n` });
  if (!parsed.ok) assert.fail(parsed.message);
  return scopeFindings({ scopes: parsed.scopes, files });
}

function warnFor(glob: string) {
  return [{ level: "WARN", glob, agents: [agent], message: `${agent}'s glob ${glob} matches no tracked file` }];
}

// Planned folder: literal folder has 2+ segments, nothing tracked under it, parent holds a tracked file.
const plannedFolderGlobs = ["src/report/*", "src/report/**", "src/report/*.ts", "src/lib/new/*"];
for (const glob of plannedFolderGlobs) {
  test(`planned folder glob ${glob} is not warned`, () => {
    assert.deepEqual(findingsFor(glob), []);
  });
}

// Still WARN: literal folder of one segment, none, a folder with tracked files, or a parent with no tracked files.
const warnGlobs = ["scr/**", "report/*", "**/x.ts", "src/*.py", "src/rep*/x.ts", "src/rep?rt/*", "src/a/b/*"];
for (const glob of warnGlobs) {
  test(`unmatched wildcard glob ${glob} still WARNs`, () => {
    assert.deepEqual(findingsFor(glob), warnFor(glob));
  });
}

// Exact path: today's rule, unchanged (its folder src/ holds tracked files, so it is a planned file).
test("exact planned path src/new.ts is not warned", () => {
  assert.deepEqual(findingsFor("src/new.ts"), []);
});

/**
 * A tracked file named like the glob's folder: the folder src/report/ can never exist while src/report is a file,
 * so src/report/* can never match. It should still WARN, as it did before the change.
 */
test("glob under a tracked file named like its folder still WARNs", () => {
  const parsed = parseScopes({ "alpha.yaml": `"src/report/*": {edit: [run]}\n` });
  if (!parsed.ok) assert.fail(parsed.message);
  const findings = scopeFindings({ scopes: parsed.scopes, files: ["src/cart.ts", "src/report"] });
  assert.deepEqual(findings, [{ level: "WARN", glob: "src/report/*", agents: ["alpha"], message: "alpha's glob src/report/* matches no tracked file" }]);
});

/** Two agents' any globs on one planned folder: their pairs are checked on the sample path, so they are an ERROR. */
test("two any globs on one planned folder are reported", () => {
  const parsed = parseScopes({ "a.yaml": "\"src/report/*\": any\n", "b.yaml": "\"src/report/**\": any\n" });
  if (!parsed.ok) assert.fail(parsed.message);
  const findings = scopeFindings({ scopes: parsed.scopes, files });
  assert.notDeepEqual(findings, [], "a and b may both change every file under src/report/, and scopes reports nothing");
});

// Two planned folder globs that overlap on no sample path are not compared.
test("planned folder globs with disjoint sample paths give no finding", () => {
  const parsed = parseScopes({ "a.yaml": "\"src/report/*.ts\": any\n", "b.yaml": "\"src/report/*.md\": any\n" });
  if (!parsed.ok) assert.fail(parsed.message);
  assert.deepEqual(scopeFindings({ scopes: parsed.scopes, files }), []);
});
