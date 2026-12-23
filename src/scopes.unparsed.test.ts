// A file sarhad does not parse has no parts to name: only `any`, or `<file>` in edit, allows an edit to it.
import { claims, parseScopes, type Scope } from "./scopes.ts";
import { diffChanges, type FileChange } from "./diff.ts";
import assert from "node:assert/strict";
import { scopeFindings } from "./overlap.ts";
import { test } from "node:test";

const KOTLIN = "fun greet() = 1\n\nfun other() = 1\n";
const EDITED: FileChange = { file: "app/Main.kt", before: KOTLIN, after: KOTLIN.replace("other() = 1", "other() = 2") };
const NOT_PARSED = "app/Main.kt is not parsed, so an edit to it needs any in alpha's scope";

function scopesOf(text: string): Scope[] {
  const parsed = parseScopes({ "alpha.yaml": `${text}\n` });
  if (!parsed.ok) assert.fail(parsed.message);
  return parsed.scopes;
}

interface VerdictOptions {
  scope: string;
}

async function verdictOf(change: FileChange, options: VerdictOptions): Promise<{ agents: string[]; why: string }> {
  const [row] = await diffChanges([change]);
  assert.equal(row.path, "<file>");
  return claims(row, scopesOf(options.scope));
}

const REFUSED = ["app/Main.kt: { edit: [greet] }", 'app/Main.kt: { edit: ["<top-level>"] }', "app/Main.kt: append", "app/Main.kt: { add: true }", 'app/Main.kt: { edit: [greet], add: ["x*"] }', '"app/**": { edit: [run] }'];
for (const scope of REFUSED) {
  test(`an edit to an unparsed file is not claimed by ${scope}`, async () => {
    assert.deepEqual(await verdictOf(EDITED, { scope }), { agents: [], why: NOT_PARSED });
  });
}

test("a new mode on an unparsed file is an edit too", async () => {
  const executable = { file: "app/Main.kt", before: KOTLIN, after: KOTLIN, modeChanged: true };
  assert.deepEqual(await verdictOf(executable, { scope: "app/Main.kt: { edit: [greet] }" }), { agents: [], why: NOT_PARSED });
});

test("an empty unparsed file that gets its first text is an edit too", async () => {
  const filled = { ...EDITED, before: "" };
  assert.deepEqual(await verdictOf(filled, { scope: "app/Main.kt: { add: true }" }), { agents: [], why: NOT_PARSED });
});

for (const scope of ["app/Main.kt: any", 'app/Main.kt: { edit: ["<file>"] }']) {
  test(`an edit to an unparsed file is claimed by ${scope}`, async () => {
    assert.deepEqual((await verdictOf(EDITED, { scope })).agents, ["alpha"]);
  });
}

for (const scope of ["app/Main.kt: append", "app/Main.kt: { add: true }"]) {
  test(`a new unparsed file is claimed by ${scope}`, async () => {
    const [row] = await diffChanges([{ file: EDITED.file, before: null, after: EDITED.after }]);
    assert.equal(row.type, "added");
    assert.deepEqual(claims(row, scopesOf(scope)).agents, ["alpha"]);
  });
}

test("an unparsed file moved with edits needs any at both ends; moved as it is, it does not", async () => {
  const scope = '"app/**": { edit: [greet] }';
  const moved = { ...EDITED, file: "app/New.kt", oldFile: "app/Main.kt" };
  assert.deepEqual((await verdictOf(moved, { scope })).agents, []);
  assert.deepEqual((await verdictOf(moved, { scope: '"app/**": any' })).agents, ["alpha"]);
  assert.deepEqual((await verdictOf({ ...moved, after: KOTLIN }, { scope })).agents, ["alpha"]);
});

test("a comment outside every entity of a parsed file is still claimed by any right on it", async () => {
  const code = "export const a = 1;\n\n// note\n\nexport const b = 2;\n";
  const [row] = await diffChanges([{ file: "src/a.ts", before: code, after: code.replace("note", "other note") }]);
  assert.equal(row.path, "<file>");
  assert.deepEqual(claims(row, scopesOf("src/a.ts: { edit: [a] }")).agents, ["alpha"]);
});

function warningsOf(scope: string): string[] {
  const files = ["app/Main.kt", "app/Two.kt", "app/deep/run.ts"];
  return scopeFindings({ scopes: scopesOf(scope), files }).map((finding) => `${finding.level} ${finding.message}`);
}

const NO_NAMES = "sarhad does not parse such a file, so it has no names; write any to allow edits to it";

test("scopes warns about names on files that are all unparsed, once, and gives no other advice on them", () => {
  assert.deepEqual(warningsOf("app/Main.kt: { edit: [greet, other] }"), [`WARN alpha's edit list (greet, other) matches nothing in app/Main.kt: ${NO_NAMES}`]);
  assert.deepEqual(warningsOf('"app/*.kt": { edit: ["Foo::bar", "a*"] }'), [`WARN alpha's edit list (Foo::bar, a*) matches nothing in app/Main.kt and 1 more: ${NO_NAMES}`]);
});

test("scopes warns about names on a planned unparsed file", () => {
  assert.deepEqual(warningsOf("app/New.kt: { edit: [greet] }"), [`WARN alpha's edit list (greet) matches nothing in app/New.kt: ${NO_NAMES}`]);
});

test("scopes warns about append and add on an existing unparsed file, by its exact path only", () => {
  const rest = "allows no edit to app/Main.kt: sarhad does not parse such a file, so it allows only creating one; write any to allow edits to it";
  assert.deepEqual(warningsOf("app/Main.kt: append"), [`WARN alpha's append ${rest}`]);
  assert.deepEqual(warningsOf("app/Main.kt: { add: true }"), [`WARN alpha's add ${rest}`]);
  assert.deepEqual(warningsOf('"app/*.kt": { add: true }'), []);
  assert.deepEqual(warningsOf("app/New.kt: { add: true }"), []);
});

test("scopes does not warn when another entry of the same agent allows the edit", () => {
  assert.deepEqual(warningsOf('app/Main.kt: { edit: [greet] }\n"app/**": any'), []);
});

test("scopes does not warn when the glob covers a parsed file, or the scope holds the whole file", () => {
  for (const scope of ['"app/**": { edit: [run] }', "app/Main.kt: any", 'app/Main.kt: { edit: ["<file>"] }']) assert.deepEqual(warningsOf(scope), []);
});
