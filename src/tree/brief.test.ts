import assert from "node:assert/strict";
import { test } from "node:test";
import { LEAD, type Member, renderBrief } from "./brief.ts";
import type { Orchestrator } from "./plan.ts";

const orchestrator: Orchestrator = { agent: "impl-01", children: ["impl-01.01", "impl-01.02"], chunkIds: [1, 2] };

const members: Member[] = [
  { agent: "impl-01.01", tokens: 120, work: [{ file: "src/a.ts", entities: ["foo", "bar"] }, { file: "src/b.ts", entities: [] }] },
  { agent: "impl-01.02", tokens: 80, leads: 2, work: [{ file: "src/c.ts", entities: ["baz"] }] },
];

const sarhad = 'In sarhad check, your part is the line named impl-01; the verdict below it is for the whole tree.';

test("renderBrief heads the brief with the agent count and the summed tokens", () => {
  const text = renderBrief(orchestrator, { members, scope: "src/a.ts: any\n" });
  assert.equal(text.startsWith("# Orchestrator impl-01, 2 agents, ~200 tokens\n\n"), true);
});

test("renderBrief writes the LEAD line as it stands, then the sarhad line, one blank line apart", () => {
  const text = renderBrief(orchestrator, { members, scope: "src/a.ts: any\n" });
  assert.equal(text.slice(0, text.indexOf("Scope:")), [
    "# Orchestrator impl-01, 2 agents, ~200 tokens",
    LEAD,
    sarhad,
    "",
  ].join("\n\n"));
});

test("renderBrief fences the scope as yaml, dropping the scope's final newline", () => {
  const text = renderBrief(orchestrator, { members, scope: "src/a.ts: any\nsrc/b.ts: append\n" });
  assert.equal(text.includes("Scope:\n\n```yaml\nsrc/a.ts: any\nsrc/b.ts: append\n```\n\n## Agents"), true);
});

test("renderBrief lists a leader's chunk count, and work as files with entities or bare files", () => {
  const text = renderBrief(orchestrator, { members, scope: "src/a.ts: any\n" });
  assert.equal(text.endsWith([
    "## Agents",
    "",
    "- impl-01.01.md, ~120 tokens: src/a.ts (foo, bar); src/b.ts",
    "- impl-01.02.md, ~80 tokens, leads 2 chunks: src/c.ts (baz)",
    "",
  ].join("\n")), true);
});

test("renderBrief writes the whole brief exactly, ending in one newline", () => {
  const text = renderBrief(orchestrator, { members, scope: "src/a.ts: any\n" });
  assert.equal(text, [
    "# Orchestrator impl-01, 2 agents, ~200 tokens",
    LEAD,
    sarhad,
    "Scope:\n\n```yaml\nsrc/a.ts: any\n```",
    "## Agents\n\n- impl-01.01.md, ~120 tokens: src/a.ts (foo, bar); src/b.ts\n- impl-01.02.md, ~80 tokens, leads 2 chunks: src/c.ts (baz)",
  ].join("\n\n") + "\n");
});
