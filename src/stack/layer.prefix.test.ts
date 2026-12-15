import assert from "node:assert/strict";
import { test } from "node:test";
import { addLayer } from "./layer.ts";

test("a top-level glob whose first segment is a wildcard overlaps a recorded glob", () => {
  const outcome = addLayer(
    { "a.yaml": "src/**: any\n" },
    { current: { "a.yaml": "src/**: any\n", "b.yaml": "\"*.ts\": any\n" }, changed: [], pending: [] },
  );
  assert.deepEqual(outcome, { ok: false, refused: [{ agent: "b", why: "overlaps a on *.ts" }] });
});

test("a literal top-level glob under a different directory is not refused by a recorded prefix", () => {
  const current = { "a.yaml": "src/a/*.md: any\n", "b.yaml": "src/b.ts: any\n" };
  const outcome = addLayer({ "a.yaml": "src/a/*.md: any\n" }, { current, changed: [], pending: [] });
  assert.deepEqual(outcome, { ok: true, files: current, added: ["b"] });
});

test("globs with equal literal prefixes overlap", () => {
  const outcome = addLayer(
    { "a.yaml": "src/a/*.ts: any\n" },
    { current: { "a.yaml": "src/a/*.ts: any\n", "b.yaml": "src/a/*.md: any\n" }, changed: [], pending: [] },
  );
  assert.deepEqual(outcome, { ok: false, refused: [{ agent: "b", why: "overlaps a on src/a/*.md" }] });
});

test("a new glob under a recorded shorter prefix is refused", () => {
  const outcome = addLayer(
    { "a.yaml": "src/*/z.md: any\n" },
    { current: { "a.yaml": "src/*/z.md: any\n", "b.yaml": "src/a/*.ts: any\n" }, changed: [], pending: [] },
  );
  assert.deepEqual(outcome, { ok: false, refused: [{ agent: "b", why: "overlaps a on src/a/*.ts" }] });
});

test("a new glob with a shorter prefix over a recorded longer one is refused", () => {
  const outcome = addLayer(
    { "a.yaml": "src/a/*.ts: any\n" },
    { current: { "a.yaml": "src/a/*.ts: any\n", "b.yaml": "src/*/z.md: any\n" }, changed: [], pending: [] },
  );
  assert.deepEqual(outcome, { ok: false, refused: [{ agent: "b", why: "overlaps a on src/*/z.md" }] });
});
