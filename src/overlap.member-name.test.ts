import { claims, parseScopes, type Scope } from "./scopes.ts";
import assert from "node:assert/strict";
import { diffChanges } from "./diff.ts";
import { scopeFindings } from "./overlap.ts";
import { test } from "node:test";

function scopesOf(edit: string): Scope[] {
  const parsed = parseScopes({ "alpha.yaml": `src/a.ts: { edit: ${edit} }\n` });
  if (!parsed.ok) assert.fail(parsed.message);
  return parsed.scopes;
}

function messagesFor(edit: string): string[] {
  const findings = scopeFindings({ scopes: scopesOf(edit), files: ["src/a.ts"] });
  return findings.map((finding) => `${finding.level} ${finding.message}`);
}

test("an edit name that names a member gets one WARN with the name to write", () => {
  const warning = `WARN alpha's edit name "Foo::bar" has a ::, so it matches nothing; edit names a top-level entity, members included: write "Foo"`;
  assert.deepEqual(messagesFor('["Foo::bar", "Foo::bar", run]'), [warning]);
});

test("a test title that holds :: gets no WARN: the title names a test, not a member", () => {
  assert.deepEqual(messagesFor('["test a::b", "describe a::b > test c"]'), []);
});

test("names with no :: get no WARN, whether or not such an entity exists", () => {
  assert.deepEqual(messagesFor('[Foo, "format#2", "describe s > test a", "<top-level>", notWrittenYet]'), []);
});

test("the WARN is right: the member name claims no edit of the member, and the name it gives does", async () => {
  const before = "export class Foo {\n  bar() { return 1; }\n}\n";
  const [member] = (await diffChanges([{ file: "src/a.ts", before, after: before.replace("1", "2") }])).filter((change) => change.path === "Foo::bar");
  assert.deepEqual(claims(member, scopesOf('["Foo::bar"]')).agents, []);
  assert.deepEqual(claims(member, scopesOf("[Foo]")).agents, ["alpha"]);
});
