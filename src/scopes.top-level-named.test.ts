import { claims, parseScopes, type Scope, sharesTopLevel } from "./scopes.ts";
import type { Change } from "./diff.ts";
import assert from "node:assert/strict";
import { diffChanges } from "./diff.ts";
import { extract } from "./entities.ts";
import { outsideGlobs } from "./grant/grant.ts";
import { scopeFindings } from "./overlap.ts";
import { test } from "node:test";

const BASE = `import { a } from "./a.ts";

export function total() { return a; }
total();
console.log("one");
`;

const NAMED = 'src/cart.ts: { edit: ["<top-level>"] }\n';

function scopesOf(files: Record<string, string>): Scope[] {
  const parsed = parseScopes(files);
  if (!parsed.ok) assert.fail(parsed.message);
  return parsed.scopes;
}

/** The `<top-level>` change that editing BASE to `after` makes. */
async function topOf(after: string): Promise<Change> {
  const changes = await diffChanges([{ file: "src/cart.ts", before: BASE, after }]);
  const top = changes.find((change) => change.path === "<top-level>");
  assert.ok(top, "expected a <top-level> change");
  return top;
}

const EDITS: Record<string, string> = {
  "a changed statement": BASE.replace('"one"', '"two"'),
  "a deleted statement": BASE.replace("total();\n", ""),
  "reordered statements": BASE.replace('total();\nconsole.log("one");\n', 'console.log("one");\ntotal();\n'),
  "a new statement": BASE + 'console.log("new");\n',
  "a deleted import": BASE.replace('import { a } from "./a.ts";\n', ""),
};

for (const [name, after] of Object.entries(EDITS)) {
  test(`${name} is claimed by a scope that names <top-level> in edit`, async () => {
    assert.deepEqual(claims(await topOf(after), scopesOf({ "f.yaml": NAMED })).agents, ["f"]);
  });
}

test("naming <top-level> gives no right to a function in the file, nor to another file's statements", async () => {
  const scopes = scopesOf({ "f.yaml": NAMED });
  const changes = await diffChanges([
    { file: "src/cart.ts", before: BASE, after: BASE.replace("return a;", "return a + 1;") },
    { file: "src/other.ts", before: "run();\n", after: "stop();\n" },
  ]);
  assert.deepEqual(changes.map((change) => [change.path, claims(change, scopes).agents]), [["total", []], ["<top-level>", []]]);
});

test("a refused edit of an existing statement says that edit can name <top-level>, also for an edit-only scope", async () => {
  const top = await topOf(EDITS["a changed statement"]);
  const reasons = ["{ edit: [total] }", "{ add: true }", "append"].map((rule) => claims(top, scopesOf({ "f.yaml": `src/cart.ts: ${rule}\n` })).why);
  assert.deepEqual(reasons, Array(3).fill("changing existing top-level statements needs <top-level> in edit, or any, in f's scope"));
});

test("a statement moved to another file is claimed when one agent names <top-level> at both ends", async () => {
  const text = 'console.log("one");\nconsole.log("two");\nconsole.log("three");\n';
  const changes = await diffChanges([{ file: "src/old.ts", before: text, after: null }, { file: "src/new.ts", before: null, after: text }]);
  const both = 'src/old.ts: { edit: ["<top-level>"] }\nsrc/new.ts: { edit: ["<top-level>"] }\n';
  const split = { "f.yaml": 'src/old.ts: { edit: ["<top-level>"] }\n', "g.yaml": 'src/new.ts: { edit: ["<top-level>"] }\n' };
  const moved = changes.filter((change) => change.path === "<top-level>" && change.type === "moved");
  assert.equal(moved.length, 1);
  assert.deepEqual(claims(moved[0], scopesOf({ "f.yaml": both })).agents, ["f"]);
  assert.deepEqual(claims(moved[0], scopesOf(split)).agents, []);
});

test("two agents that name <top-level> on one file are an ERROR, as is any beside it; on two files they are not", () => {
  const files = ["src/cart.ts", "src/other.ts"];
  const pairs = [NAMED, "src/cart.ts: any\n", 'src/other.ts: { edit: ["<top-level>"] }\n', "src/cart.ts: { edit: [total], add: true }\n"];
  const messages = pairs.map((beta) => scopeFindings({ scopes: scopesOf({ "alpha.yaml": NAMED, "beta.yaml": beta }), files }).map((finding) => `${finding.level} ${finding.message}`));
  assert.deepEqual(messages, [["ERROR alpha and beta both edit <top-level>"], ["ERROR beta's any scope overlaps alpha's"], [], []]);
});

test("sharesTopLevel: two holders collide when one names it; import-line claims and any scopes alone do not", async () => {
  const top = await topOf(BASE + 'console.log("new");\n');
  function shares(files: Record<string, string>): boolean {
    const scopes = scopesOf(files);
    return sharesTopLevel(top, { agents: claims(top, scopes).agents, scopes });
  }
  const betas = [NAMED, "src/cart.ts: any\n", "src/cart.ts: { edit: [total] }\n", "src/cart.ts: append\n"];
  assert.deepEqual(betas.map((beta) => shares({ "alpha.yaml": NAMED, "beta.yaml": beta })), [true, true, false, false]);
  assert.equal(shares({ "alpha.yaml": "src/cart.ts: any\n", "beta.yaml": "src/cart.ts: any\n" }), false);
});

test("a child may name <top-level> only when its parent names it or holds any", () => {
  function outside(parent: string): string[] {
    return outsideGlobs("a.b", { agents: ["a", "a.b"], scopes: scopesOf({ "a.yaml": `src/cart.ts: ${parent}\n`, "a.b.yaml": NAMED }) });
  }
  assert.deepEqual(['{ edit: ["<top-level>"] }', "any", "{ edit: [total], add: true }", "append"].map(outside), [[], [], ["src/cart.ts"], ["src/cart.ts"]]);
});

test("no declaration is an entity named <top-level>", async () => {
  const sources: Record<string, string> = {
    "src/a.ts": 'declare module "<top-level>" { export const a: number; }\nexport class A { "<top-level>"() {} }\n',
    "src/a.test.ts": 'import { test } from "node:test";\ntest("<top-level>", () => {});\n',
    "src/a.zig": 'pub fn @"<top-level>"() void {}\n',
  };
  const extracted = await Promise.all(Object.entries(sources).map(([file, text]) => extract(file, text)));
  const declared = extracted.map((entities) => (entities ?? []).filter((entity) => entity.kind !== "module"));
  assert.ok(declared.every((entities) => entities.length > 0));
  assert.ok(declared.every((entities) => entities.every((entity) => entity.path !== "<top-level>")));
});
