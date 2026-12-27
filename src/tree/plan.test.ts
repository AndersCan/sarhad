import assert from "node:assert/strict";
import { test } from "node:test";
import { planTree } from "./plan.ts";

/** The ids from 0 up to, not including, `count`. */
function range(count: number): number[] {
  return Array.from({ length: count }, (_, index) => index);
}

test("no ids give no orchestrators and no agents", () => {
  assert.deepEqual(planTree([], { fanout: 3, prefix: "fill" }), { orchestrators: [], agents: new Map() });
});

test("one id is the agent fill-01 directly, with no orchestrator", () => {
  assert.deepEqual(planTree([0], { fanout: 3, prefix: "fill" }), {
    orchestrators: [],
    agents: new Map([[0, "fill-01"]]),
  });
});

test("fanout ids are each a chunk's agent directly at the top", () => {
  assert.deepEqual(planTree([0, 1, 2], { fanout: 3, prefix: "fill" }), {
    orchestrators: [],
    agents: new Map([
      [0, "fill-01"],
      [1, "fill-02"],
      [2, "fill-03"],
    ]),
  });
});

test("fanout plus one ids split into two orchestrators of two", () => {
  assert.deepEqual(planTree([0, 1, 2, 3], { fanout: 3, prefix: "fill" }), {
    orchestrators: [
      { agent: "fill-01", children: ["fill-01.01", "fill-01.02"], chunkIds: [0, 1] },
      { agent: "fill-02", children: ["fill-02.01", "fill-02.02"], chunkIds: [2, 3] },
    ],
    agents: new Map([
      [0, "fill-01.01"],
      [1, "fill-01.02"],
      [2, "fill-02.01"],
      [3, "fill-02.02"],
    ]),
  });
});

test("3 ids with fanout 2: the single-id subgroup is an agent, not an orchestrator", () => {
  assert.deepEqual(planTree([0, 1, 2], { fanout: 2, prefix: "fill" }), {
    orchestrators: [{ agent: "fill-01", children: ["fill-01.01", "fill-01.02"], chunkIds: [0, 1] }],
    agents: new Map([
      [0, "fill-01.01"],
      [1, "fill-01.02"],
      [2, "fill-02"],
    ]),
  });
});

test("subgroup sizes differ by at most one, the larger first, in the fewest subgroups", () => {
  assert.deepEqual(planTree(range(7), { fanout: 3, prefix: "fill" }), {
    orchestrators: [
      { agent: "fill-01", children: ["fill-01.01", "fill-01.02", "fill-01.03"], chunkIds: [0, 1, 2] },
      { agent: "fill-02", children: ["fill-02.01", "fill-02.02"], chunkIds: [3, 4] },
      { agent: "fill-03", children: ["fill-03.01", "fill-03.02"], chunkIds: [5, 6] },
    ],
    agents: new Map([
      [0, "fill-01.01"],
      [1, "fill-01.02"],
      [2, "fill-01.03"],
      [3, "fill-02.01"],
      [4, "fill-02.02"],
      [5, "fill-03.01"],
      [6, "fill-03.02"],
    ]),
  });
});

test("125 ids with fanout 5 make exactly three levels, in integer steps", () => {
  const tree = planTree(range(125), { fanout: 5, prefix: "fill" });
  assert.equal(tree.orchestrators.length, 30);
  assert.deepEqual(tree.orchestrators[0], {
    agent: "fill-01",
    children: ["fill-01.01", "fill-01.02", "fill-01.03", "fill-01.04", "fill-01.05"],
    chunkIds: range(25),
  });
  assert.deepEqual(tree.orchestrators[1], {
    agent: "fill-01.01",
    children: ["fill-01.01.01", "fill-01.01.02", "fill-01.01.03", "fill-01.01.04", "fill-01.01.05"],
    chunkIds: range(5),
  });
  assert.equal(tree.agents.get(0), "fill-01.01.01");
  assert.equal(tree.agents.get(124), "fill-05.05.05");
});

test("126 ids with fanout 5 cut the top into 63 and 63, then 21s, then 5, 4, 4, 4, 4", () => {
  const tree = planTree(range(126), { fanout: 5, prefix: "fill" });
  assert.deepEqual(tree.orchestrators[0], {
    agent: "fill-01",
    children: ["fill-01.01", "fill-01.02", "fill-01.03"],
    chunkIds: range(63),
  });
  assert.deepEqual(tree.orchestrators[1], {
    agent: "fill-01.01",
    children: ["fill-01.01.01", "fill-01.01.02", "fill-01.01.03", "fill-01.01.04", "fill-01.01.05"],
    chunkIds: range(21),
  });
  assert.equal(tree.agents.get(0), "fill-01.01.01.01");
  assert.equal(tree.agents.get(125), "fill-02.03.05.04");
});

test("a dotted prefix is used as given at the top and below", () => {
  assert.deepEqual(planTree([0, 1, 2], { fanout: 2, prefix: "a.fill" }), {
    orchestrators: [{ agent: "a.fill-01", children: ["a.fill-01.01", "a.fill-01.02"], chunkIds: [0, 1] }],
    agents: new Map([
      [0, "a.fill-01.01"],
      [1, "a.fill-01.02"],
      [2, "a.fill-02"],
    ]),
  });
});

test("sibling numbers are at least two digits and as wide as the sibling count needs", () => {
  const ninetyNine = planTree(range(99), { fanout: 99, prefix: "fill" });
  assert.equal(ninetyNine.agents.get(0), "fill-01");
  assert.equal(ninetyNine.agents.get(98), "fill-99");
  const hundred = planTree(range(100), { fanout: 100, prefix: "fill" });
  assert.equal(hundred.agents.get(0), "fill-001");
  assert.equal(hundred.agents.get(99), "fill-100");
});

test("every size and fanout gives a tree with each chunk once, within the bounds", () => {
  for (let fanout = 2; fanout <= 7; fanout++) {
    for (let size = 0; size <= 200; size++) {
      const ids = range(size);
      const tree = planTree(ids, { fanout, prefix: "fill" });
      const where = `size ${size}, fanout ${fanout}`;
      assert.deepEqual([...tree.agents.keys()].sort((a, b) => a - b), ids, where);
      const names = [...tree.agents.values(), ...tree.orchestrators.map((orchestrator) => orchestrator.agent)];
      assert.equal(new Set(names).size, names.length, `unique names, ${where}`);
      const top = names.filter((name) => !name.includes("."));
      assert.ok(top.length <= fanout, `top has at most fanout, ${where}`);
      for (const orchestrator of tree.orchestrators) {
        assert.ok(orchestrator.children.length >= 2, `at least 2 children, ${where}`);
        assert.ok(orchestrator.children.length <= fanout, `at most fanout children, ${where}`);
        for (const child of orchestrator.children) {
          assert.ok(child.startsWith(`${orchestrator.agent}.`), `child under its parent, ${where}`);
          assert.equal(child.split(".").length, orchestrator.agent.split(".").length + 1, `one part deeper, ${where}`);
        }
      }
    }
  }
});
