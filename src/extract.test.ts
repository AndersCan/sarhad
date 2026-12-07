import assert from "node:assert/strict";
import { dtsApi } from "./plugins/typescript.ts";
import { extract } from "./entities.ts";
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
  assert.deepEqual(entities.map((entity) => entity.path), ["test rejects empty checkout", "test it's empty", "<top-level>"]);
});
