import { extract, syntaxTree } from "./entities.ts";
import assert from "node:assert/strict";
import { dtsApi } from "./plugins/typescript.ts";
import { test } from "node:test";

test(".d.ts: an inline import type with type arguments ends at its own declaration", async () => {
  const text = `export declare function renderPrompt(opts: {
    onAnswer: () => void;
}): import("lit/directive.js").DirectiveResult<{
    new (_part: PartInfo): Keyed<TemplateResult>;
}>;
export declare function renderFollowUp(opts: { label: string }): Wrapper<{ new (p: Part): Result }>;
export declare function isReady(shownAt: () => number | undefined): boolean;
//# sourceMappingURL=prompt.d.ts.map
`;
  assert.deepEqual(await dtsApi({ file: "prompt.d.ts", text }), [
    { path: "renderPrompt", decl: 'export function renderPrompt(opts: { onAnswer: () => void; }): import("lit/directive.js").DirectiveResult<{ new (_part: PartInfo): Keyed<TemplateResult>; }>;' },
    { path: "renderFollowUp", decl: "export function renderFollowUp(opts: { label: string }): Wrapper<{ new (p: Part): Result }>;" },
    { path: "isReady", decl: "export function isReady(shownAt: () => number | undefined): boolean;" },
  ]);
});

test("test file: it and test cases are entities, describe is not", async () => {
  const text = `describe('Cart', () => {
  it('rejects empty checkout', () => {});
  test("it's empty", () => {});
});
`;
  const entities = (await extract("cart.test.ts", text)) ?? [];
  assert.deepEqual(entities.map((entity) => entity.path), [
    "describe Cart > test rejects empty checkout", "describe Cart > test it's empty", "<top-level>",
  ]);
});

test(".d.ts: a non-exported declaration and a nested member are not API entries", async () => {
  const text = `export declare class Box {
    grow(): void;
}
declare function hidden(): void;
//# sourceMappingURL=box.d.ts.map
`;
  assert.deepEqual(await dtsApi({ file: "box.d.ts", text }), [
    { path: "Box", decl: "export class Box { grow(): void; }" },
  ]);
});

test("same case name in two suites: deleting one suite leaves the other's path unchanged", async () => {
  const suiteB = `describe("B", () => {
  it("works", () => {});
});
`;
  const both = `describe("A", () => {
  it("works", () => {});
});
${suiteB}`;
  const before = (await extract("cart.test.ts", both)) ?? [];
  const after = (await extract("cart.test.ts", suiteB)) ?? [];
  function casePaths(entities: typeof before): string[] {
    const all = entities.map((entity) => entity.path);
    return all.filter((p) => p !== "<top-level>");
  }
  assert.deepEqual(casePaths(before), ["describe A > test works", "describe B > test works"]);
  assert.deepEqual(casePaths(after), ["describe B > test works"]);
});

test("syntaxTree: parses a file sarhad has a grammar for, and gives nothing for one it has not", async () => {
  const tree = await syntaxTree("a.ts", { text: "const total = 1;\n" });
  assert.deepEqual([tree?.rootNode.type, tree?.rootNode.text, await syntaxTree("notes.md", { text: "# total\n" })], ["program", "const total = 1;\n", undefined]);
});
