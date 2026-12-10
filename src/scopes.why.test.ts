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

test("sarhad#60: a modified entity claimed by one agent has an empty why", async () => {
  const before = "export function foo() {\n  return n + 1;\n}\nexport function bar() {\n  return 2;\n}\n";
  const after = "export function foo() {\n  return n + \"x\";\n}\n";
  const changes = await diffChanges([{ file: "src/a.ts", before, after }]);
  const foo = changes.find((c) => c.path === "foo");
  assert.ok(foo);
  assert.equal(foo.type, "modified");
  const verdict = claims(foo, scopesOf({ "f.yaml": "src/a.ts:\n  edit: [foo, bar]\n" }));
  assert.deepEqual(verdict.agents, ["f"]);
  assert.equal(verdict.why, "");
});

test("sarhad#60: a modified entity claimed by one agent is not given another scope's refusal as why", async () => {
  const before = "export function foo() {\n  return n + 1;\n}\n";
  const after = "export function foo() {\n  return n + \"x\";\n}\n";
  const [foo] = await diffChanges([{ file: "src/a.ts", before, after }]);
  const verdict = claims(foo, scopesOf({
    "f.yaml": "src/a.ts:\n  edit: [foo]\n",
    "g.yaml": "src/**:\n  edit: [other]\n",
  }));
  assert.deepEqual(verdict.agents, ["f"]);
  assert.equal(verdict.why, "");
});

test("sarhad#144: a move refused at both ends shows the destination refusal, not another scope's source refusal", async () => {
  const [move] = await diffChanges([{ file: "lib/c.ts", oldFile: "src/b.ts", before: RUN, after: RUN }]);
  const verdict = claims(move, scopesOf({
    "a.yaml": "src/**:\n  edit: [run]\n",
    "b.yaml": "lib/**:\n  edit: [run]\n",
    "c.yaml": "src/**:\n  edit: [other]\n",
  }));
  assert.deepEqual(verdict.agents, []);
  assert.equal(verdict.why, "cannot add to lib/c.ts");
});

test("sarhad#60: a top-level change has no why when a scope covers its file, and says so when none does", async () => {
  const before = "import { x } from \"./x.ts\";\nexport const a = x;\n";
  const after = "import { x, y } from \"./x.ts\";\nexport const a = x;\n";
  const changes = await diffChanges([{ file: "src/a.ts", before, after }]);
  const top = changes.find((c) => c.path === "<top-level>");
  assert.ok(top);
  assert.deepEqual(claims(top, scopesOf({ "f.yaml": "src/a.ts:\n  edit: [a]\n" })), { agents: ["f"], why: "" });
  assert.deepEqual(claims(top, scopesOf({ "f.yaml": "lib/**: any\n" })), { agents: [], why: "no scope covers this file" });
});
