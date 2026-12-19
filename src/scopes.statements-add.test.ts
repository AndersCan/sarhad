import { claims, parseScopes } from "./scopes.ts";
import { extract } from "./entities.ts";
import type { Change, FileChange } from "./diff.ts";
import assert from "node:assert/strict";
import { diffChanges } from "./diff.ts";
import { test } from "node:test";

interface TopOfOptions { before: FileChange["before"]; after: string }
interface AgentsForOptions { scopes: string }

const CART = "export function total(): number {\n  return 1;\n}\n\nconsole.log(\"ready\");\nregister(\n  \"cart\",\n);\n";

function scopesOf(files: Record<string, string>) {
  const parsed = parseScopes(files);
  assert.equal(parsed.ok, true);
  return parsed.ok ? parsed.scopes : [];
}

async function topOf(file: string, options: TopOfOptions): Promise<Change> {
  const changes = await diffChanges([{ file, before: options.before, after: options.after }]);
  const top = changes.find((c) => c.path === "<top-level>");
  assert.ok(top, "expected a <top-level> change");
  return top;
}

function agentsFor(top: Change, options: AgentsForOptions): string[] {
  return claims(top, scopesOf({ "f.yaml": options.scopes })).agents;
}

test("a statement appended at top level is claimed by add and append scopes", async () => {
  const top = await topOf("src/cart.ts", { before: CART, after: CART + "console.log(\"new\");\n" });
  assert.deepEqual(agentsFor(top, { scopes: "src/cart.ts:\n  add: true\n" }), ["f"]);
  assert.deepEqual(agentsFor(top, { scopes: "src/cart.ts: append\n" }), ["f"]);
});

test("a statement inserted between existing top-level statements is claimed by an add scope", async () => {
  const after = CART.replace("console.log(\"ready\");\n", "console.log(\"ready\");\nconsole.log(\"new\");\n");
  const top = await topOf("src/cart.ts", { before: CART, after });
  assert.deepEqual(agentsFor(top, { scopes: "src/cart.ts:\n  add: true\n" }), ["f"]);
});

test("changing an existing top-level statement is not claimed by add or append, only by any", async () => {
  const top = await topOf("src/cart.ts", { before: CART, after: CART.replace("\"ready\"", "\"steady\"") });
  assert.deepEqual(agentsFor(top, { scopes: "src/cart.ts:\n  add: true\n" }), []);
  assert.deepEqual(agentsFor(top, { scopes: "src/cart.ts: append\n" }), []);
  assert.deepEqual(agentsFor(top, { scopes: "src/cart.ts: any\n" }), ["f"]);
  assert.notEqual(claims(top, scopesOf({ "f.yaml": "src/cart.ts:\n  add: true\n" })).why, "");
});

test("growing an existing top-level statement is not claimed by an add scope", async () => {
  const top = await topOf("src/cart.ts", { before: CART, after: CART.replace("  \"cart\",\n", "  \"cart\",\n  \"tax\",\n") });
  assert.deepEqual(agentsFor(top, { scopes: "src/cart.ts:\n  add: true\n" }), []);
});

test("deleting an existing top-level statement is not claimed by an add scope", async () => {
  const top = await topOf("src/cart.ts", { before: CART, after: CART.replace("console.log(\"ready\");\n", "") });
  assert.deepEqual(agentsFor(top, { scopes: "src/cart.ts:\n  add: true\n" }), []);
});

test("reordering existing top-level statements is not claimed by an add scope", async () => {
  const after = "export function total(): number {\n  return 1;\n}\n\nregister(\n  \"cart\",\n);\nconsole.log(\"ready\");\n";
  const top = await topOf("src/cart.ts", { before: CART, after });
  assert.deepEqual(agentsFor(top, { scopes: "src/cart.ts:\n  add: true\n" }), []);
});

test("moving an import after an unchanged statement is claimed by an add scope", async () => {
  const top = await topOf("src/m.ts", { before: "import a from \"a\";\nf();\n", after: "f();\nimport a from \"a\";\n" });
  assert.deepEqual(agentsFor(top, { scopes: "src/m.ts:\n  add: true\n" }), ["f"]);
});

const DESCRIBE_BEFORE = "describe(\"cart\", () => {\n  test(\"a\", () => {});\n});\n";

test("adding a test with a semicolon inside an existing describe is claimed by an add scope", async () => {
  const before = "describe(\"cart\", () => {\n  test(\"a\", () => {\n    expect(1).toBe(1);\n  });\n});\n";
  const after = "describe(\"cart\", () => {\n  test(\"a\", () => {\n    expect(1).toBe(1);\n  });\n  test(\"b\", () => {\n    expect(2).toBe(2);\n  });\n});\n";
  const changes = await diffChanges([{ file: "src/cart.test.ts", before, after }]);
  const parsed = parseScopes({ "f.yaml": "src/cart.test.ts:\n  add: true\n" });
  assert.ok(parsed.ok);
  for (const c of changes) assert.deepEqual(claims(c, parsed.scopes), { agents: ["f"], why: "" }, c.path);
});

test("adding a beforeEach inside an existing describe is claimed by an add scope", async () => {
  const before = "describe(\"cart\", () => {\n  test(\"a\", () => {\n    expect(1).toBe(1);\n  });\n});\n";
  const after = "describe(\"cart\", () => {\n  beforeEach(() => {});\n  test(\"a\", () => {\n    expect(1).toBe(1);\n  });\n});\n";
  const changes = await diffChanges([{ file: "src/cart.test.ts", before, after }]);
  const parsed = parseScopes({ "f.yaml": "src/cart.test.ts:\n  add: true\n" });
  assert.ok(parsed.ok);
  for (const c of changes) assert.deepEqual(claims(c, parsed.scopes), { agents: ["f"], why: "" }, c.path);
});

test("adding a declarator to an existing top-level const is claimed by an add scope", async () => {
  const top = await topOf("src/m.ts", { before: "export const x = 1, y = 2;\n", after: "export const x = 1, y = 2, z = 3;\n" });
  assert.deepEqual(agentsFor(top, { scopes: "src/m.ts:\n  add: true\n" }), ["f"]);
});

test("renaming an existing top-level describe holding tests is judged as before and claimed by an add scope", async () => {
  const top = await topOf("src/cart.test.ts", { before: DESCRIBE_BEFORE, after: DESCRIBE_BEFORE.replace("\"cart\"", "\"basket\"") });
  assert.deepEqual(agentsFor(top, { scopes: "src/cart.test.ts:\n  add: true\n" }), ["f"]);
});

const MARKERS = "const a = 1;\n<<<<<<< HEAD\nconst b = 2;\n=======\nconst b = 3;\n>>>>>>> topic\n";

test("deleting a statement that follows conflict markers is not claimed by an add scope, as without markers", async () => {
  const before = MARKERS + "register(\"cart\");\nregister(\"tax\");\n";
  const after = MARKERS + "register(\"tax\");\n";
  const top = await topOf("src/p.ts", { before, after });
  assert.deepEqual(agentsFor(top, { scopes: "src/p.ts:\n  add: true\n" }), []);
  const control = await topOf("src/p.ts", {
    before: "const a = 1;\nconst b = 3;\nregister(\"cart\");\nregister(\"tax\");\n",
    after: "const a = 1;\nconst b = 3;\nregister(\"tax\");\n",
  });
  assert.deepEqual(agentsFor(control, { scopes: "src/p.ts:\n  add: true\n" }), []);
});

test("conflict marker lines leave the statement units equal to the plain file's", async () => {
  const withMarkers = 'register("a");\n<<<<<<< HEAD\nregister("b");\n=======\nregister("c");\n>>>>>>> topic\n';
  const plain = 'register("a");\nregister("b");\nregister("c");\n';
  const unitsOf = async (text: string) => (await extract("src/p.ts", text))?.find((e) => e.path === "<top-level>")?.parts?.statements.units;
  assert.deepEqual(await unitsOf(withMarkers), await unitsOf(plain));
  assert.equal((await unitsOf(withMarkers))?.length, 3);
});

test("changing a substitution on a template line that looks like a conflict marker is still a change", async () => {
  const before = "register(`\n======= ${count}\n`);\nregister(\"cart\");\n";
  const top = await topOf("src/p.ts", { before, after: before.replace("${count}", "${total}") });
  assert.deepEqual(agentsFor(top, { scopes: "src/p.ts:\n  add: true\n" }), []);
  assert.deepEqual(agentsFor(top, { scopes: "src/p.ts: any\n" }), ["f"]);
});

test("deleting a statement that a conflict block splits is not claimed by an add scope", async () => {
  const split = 'const x = foo(\n<<<<<<< HEAD\n  a,\n=======\n  b,\n>>>>>>> topic\n);\n';
  const top = await topOf("src/p.ts", { before: split + 'register("tax");\n', after: 'register("tax");\n' });
  assert.deepEqual(agentsFor(top, { scopes: "src/p.ts:\n  add: true\n" }), []);
});
