import assert from "node:assert/strict";
import { test } from "node:test";
import { addLayer } from "./layer.ts";

test("a new agent whose scope shares a tracked file with a recorded agent is refused with that file", () => {
  const outcome = addLayer(
    { "a.yaml": "src/shared.ts: any\n" },
    {
      current: { "a.yaml": "src/shared.ts: any\n", "b.yaml": "src/**: any\n" },
      changed: [],
      tracked: ["src/shared.ts"],
    },
  );
  assert.deepEqual(outcome, {
    ok: false,
    refused: [{ agent: "b", why: "overlaps a on src/shared.ts" }],
  });
});

test("current scope files that do not parse refuse the new agents alone", () => {
  const outcome = addLayer(
    { "a.yaml": "src/a.ts: any\n" },
    {
      current: { "a.yaml": "src/a.ts: any\n", "b.yaml": "src/b.ts: any\n", "b.yml": "src/b.ts: any\n" },
      changed: [],
      tracked: [],
    },
  );
  assert.deepEqual(outcome, {
    ok: false,
    refused: [{ agent: "b", why: "scopes do not read" }],
  });
});

test("recorded scope files that do not parse refuse the new agents alone", () => {
  const outcome = addLayer(
    { "a.yaml": "src/a.ts: any\n", "a.yml": "src/a.ts: any\n" },
    {
      current: { "a.yaml": "src/a.ts: any\n", "b.yaml": "src/b.ts: any\n" },
      changed: [],
      tracked: [],
    },
  );
  assert.deepEqual(outcome, {
    ok: false,
    refused: [
      { agent: "a", why: "removed since recorded" },
      { agent: "b", why: "scopes do not read" },
    ],
  });
});
