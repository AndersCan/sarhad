import { claims, parseScopes } from "./scopes.ts";
import assert from "node:assert/strict";
import { diffChanges } from "./diff.ts";
import { scopeFindings } from "./overlap.ts";
import { test } from "node:test";

function scopesOf(files: Record<string, string>) {
  const parsed = parseScopes(files);
  assert.equal(parsed.ok, true);
  return parsed.ok ? parsed.scopes : [];
}

test("sarhad#33: a scalar edit value is one name, so disjoint names give no ERROR", () => {
  const parsed = parseScopes({
    "a.yaml": "src/parse.ts:\n  edit: parseHeader\n",
    "b.yaml": "src/parse.ts:\n  edit: Options\n",
  });
  if (!parsed.ok) assert.fail(parsed.message);
  const got = scopeFindings({ scopes: parsed.scopes, files: ["src/parse.ts"] });
  assert.deepEqual(got.filter((finding) => finding.level === "ERROR"), []);
});

test("sarhad#33: a scalar edit value is read as a one-item edit list", () => {
  const parsed = parseScopes({ "a.yaml": "src/parse.ts:\n  edit: parseHeader\n" });
  assert.deepEqual(parsed.ok && parsed.scopes[0].rule.edit, ["parseHeader"]);
});

test("sarhad#151: a scalar edit value matches only the whole name, not a substring", async () => {
  const [change] = await diffChanges([{ file: "src/a.ts", oldFile: "src/a.ts", before: "export const a = 1;\n", after: "export const a = 2;\n" }]);
  assert.deepEqual(claims(change, scopesOf({ "agentA.yaml": "src/a.ts:\n  edit: ab\n" })).agents, []);
});

test("sarhad#120: a scope value that is a scalar other than any or append is refused", () => {
  assert.deepEqual(parseScopes({ "alpha.yaml": "src/new.ts: add\n" }), {
    ok: false,
    message: 'scope "src/new.ts" in .scopes/alpha.yaml: "add" is not any, append or a mapping',
  });
});

test("a scope value that is a list is refused, not read as no rights", () => {
  assert.deepEqual(parseScopes({ "a.yaml": "src/**: [a]\n" }), {
    ok: false,
    message: 'scope "src/**" in .scopes/a.yaml: a list is not any, append or a mapping with edit and add',
  });
});

test("sarhad#120: a null scope value keeps today's empty rule", () => {
  const parsed = parseScopes({ "alpha.yaml": "src/new.ts:\n" });
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.ok && parsed.scopes[0].rule, { edit: [], add: false, any: false, append: false });
});

test("sarhad#64: an unquoted leading ** scope key is refused by name and file, not as a bare YAML error", () => {
  const parsed = parseScopes({ "g.yaml": "**a/b.ts: any\n" });
  assert.equal(parsed.ok, false);
  assert.ok(!parsed.ok && parsed.message.startsWith(".scopes/g.yaml: "), JSON.stringify(parsed));
});

test("sarhad#157: a scope file that is not valid YAML is refused with the file name and the YAML error", () => {
  const parsed = parseScopes({ "alpha.yml": '"src/a.ts": [\n' });
  assert.equal(parsed.ok, false);
  assert.ok(!parsed.ok && /^\.scopes\/alpha\.yml: \S/.test(parsed.message), JSON.stringify(parsed));
  // The YAML error's own message follows the file name, not its class name.
  assert.ok(!parsed.ok && !parsed.message.includes("YAMLParseError"), JSON.stringify(parsed));
});

for (const [text, shown] of [["42\n", "42"], ["any\n", "any"], ["true\n", "true"]]) {
  test(`sarhad#192: a scope file that parses to the scalar ${shown} is refused, not read as no rules`, () => {
    assert.deepEqual(parseScopes({ "alpha.yaml": text }), {
      ok: false,
      message: `.scopes/alpha.yaml: "${shown}" is not a mapping of globs`,
    });
  });
}

test("sarhad#192: an empty scope file still reads as no rules", () => {
  assert.deepEqual(parseScopes({ "alpha.yaml": "" }), { ok: true, scopes: [] });
});
