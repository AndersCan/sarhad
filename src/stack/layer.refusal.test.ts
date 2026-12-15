import assert from "node:assert/strict";
import { test } from "node:test";
import { addLayer } from "./layer.ts";

test("a new agent whose glob could share a file with a recorded agent is refused with its glob", () => {
  const outcome = addLayer(
    { "a.yaml": "src/shared.ts: any\n" },
    {
      current: { "a.yaml": "src/shared.ts: any\n", "b.yaml": "src/**: any\n" },
      changed: [], pending: [],
    },
  );
  assert.deepEqual(outcome, {
    ok: false,
    refused: [{ agent: "b", why: "overlaps a on src/**" }],
  });
});

test("current scope files that do not parse refuse the new agents alone", () => {
  const outcome = addLayer(
    { "a.yaml": "src/a.ts: any\n" },
    {
      current: { "a.yaml": "src/a.ts: any\n", "b.yaml": "src/b.ts: any\n", "b.yml": "src/b.ts: any\n" },
      changed: [], pending: [],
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
      changed: [], pending: [],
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
