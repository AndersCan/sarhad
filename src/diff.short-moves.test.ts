import { claims, parseScopes } from "./scopes.ts";
import assert from "node:assert/strict";
import { type Change, diffChanges } from "./diff.ts";
import { test } from "node:test";

interface MoveOptions {
  /** The declaration taken out of src/a.ts. */
  removed: string;
  /** The declaration added to src/b.ts. */
  added: string;
}

const KEPT = "export function kept() { return 0; }\n";

function changesOf(options: MoveOptions): Promise<Change[]> {
  return diffChanges([
    { file: "src/a.ts", before: `${KEPT}${options.removed}\n`, after: KEPT },
    { file: "src/b.ts", before: KEPT, after: `${KEPT}${options.added}\n` },
  ]);
}

function shown(changes: Change[]): string[] {
  return changes.map((change) => `${change.type} ${change.file} ${change.path}`);
}

const SHORT: MoveOptions[] = [
  { removed: "export const a = 1;", added: "export const b = 1;" },
  { removed: 'const a = "x";', added: 'const b = "x";' },
  { removed: "export type A = string;", added: "export type B = string;" },
  { removed: "export function a() {}", added: "export function b() {}" },
  { removed: "export interface A { x: number }", added: "export interface B { x: number }" },
];

for (const options of SHORT) {
  test(`${options.removed} gone from one file and ${options.added} new in another are two changes`, async () => {
    const changes = await changesOf(options);
    const [gone, fresh] = changes.map((change) => change.path);
    assert.deepEqual(shown(changes), [`deleted src/a.ts ${gone}`, `added src/b.ts ${fresh}`]);
  });
}

test("two agents that each make one of the two changes are both in scope", async () => {
  const parsed = parseScopes({ "alpha.yaml": "src/a.ts: any\n", "beta.yaml": "src/b.ts: { add: true }\n" });
  if (!parsed.ok) assert.fail(parsed.message);
  const agents = (await changesOf(SHORT[0])).map((change) => claims(change, parsed.scopes).agents);
  assert.deepEqual(agents, [["alpha"], ["beta"]]);
});

const PAIRED: Record<string, MoveOptions & { row: string }> = {
  "a short declaration that keeps its name is moved": { removed: "export const a = 1;", added: "export const a = 1;", row: "moved src/b.ts a" },
  "a longer one is moved, whatever its name": { removed: "export function a() { return 1; }", added: "export function b() { return 1; }", row: "moved src/b.ts b" },
};

for (const [name, options] of Object.entries(PAIRED)) {
  test(name, async () => {
    assert.deepEqual(shown(await changesOf(options)), [options.row]);
  });
}

test("a short declaration given another name in its own file is renamed", async () => {
  const changes = await diffChanges([{ file: "src/a.ts", before: "export const a = 1;\n", after: "export const b = 1;\n" }]);
  assert.deepEqual(shown(changes), ["renamed src/a.ts b"]);
});
