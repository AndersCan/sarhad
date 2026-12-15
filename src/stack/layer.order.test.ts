import assert from "node:assert/strict";
import { test } from "node:test";
import { addLayer } from "./layer.ts";

test("agents sharing a name across two scope files list their refusals in a stable order", () => {
  const outcome = addLayer(
    { "a.yaml": "src/a.ts: any\n", "a.yml": "src/b.ts: any\n" },
    { current: { "a.yaml": "src/z.ts: any\n" }, changed: [], tracked: [] },
  );
  assert.deepEqual(outcome, {
    ok: false,
    refused: [
      { agent: "a", why: "changed since recorded" },
      { agent: "a", why: "removed since recorded" },
    ],
  });
});

test("a child is judged after its parent even when it is listed first", () => {
  const outcome = addLayer(
    {},
    {
      current: { "b.q.yaml": "src/q/**: any\n", "a.z.yaml": "docs/**: any\n", "b.yaml": "src/**: any\n" },
      changed: ["src/q/y.ts"],
      tracked: [],
    },
  );
  assert.deepEqual(outcome, {
    ok: false,
    refused: [
      { agent: "a.z", why: "parent a has no scope file" },
      { agent: "b", why: "matches changed file src/q/y.ts" },
      { agent: "b.q", why: "parent b refused" },
    ],
  });
});

test("an agent nested exactly ten levels deep is accepted", () => {
  const letters = ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"];
  const names: string[] = [];
  const current: Record<string, string> = {};
  let name = "";
  for (const letter of letters) {
    name = name === "" ? letter : `${name}.${letter}`;
    names.push(name);
    current[`${name}.yaml`] = "src/**: any\n";
  }
  assert.deepEqual(addLayer({}, { current, changed: [], tracked: [] }), { ok: true, files: current, added: names });
});

// EQUIVALENT: layer.ts:74 (sameFiles returning undefined): with identical files the full path finds no candidate agents, no changed or removed recorded file, so it returns the same { ok: true, files, added: [] } by value.
