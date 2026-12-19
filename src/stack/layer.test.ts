import assert from "node:assert/strict";
import { test } from "node:test";
import { addedLine, addLayer, refusalLine } from "./layer.ts";
import { claims, parseScopes } from "../scopes.ts";
import type { Change } from "../diff.ts";

const base = "1a2b3c4d5e6f";

test("identical current files are ok with nothing added", () => {
  const files = { "a.yaml": "src/**: any\n" };
  assert.deepEqual(addLayer(files, { current: { ...files }, changed: [], pending: [] }), { ok: true, files, added: [] });
});

test("a child inside a granted parent is added as a layer", () => {
  const outcome = addLayer(
    { "a.yaml": "src/**: any\n" },
    { current: { "a.yaml": "src/**: any\n", "a.b.yaml": "src/x/**: any\n" }, changed: ["src/x/y.ts"], pending: [] },
  );
  assert.deepEqual(outcome, {
    ok: true,
    files: { "a.b.yaml": "src/x/**: any\n", "a.yaml": "src/**: any\n" },
    added: ["a.b"],
  });
});

test("a changed recorded file is refused, a removed one too", () => {
  const outcome = addLayer(
    { "a.yaml": "src/a.ts: any\n", "b.yaml": "docs/**: any\n" },
    { current: { "a.yaml": "src/a.ts: any\nsrc/b.ts: any\n" }, changed: [], pending: [] },
  );
  assert.deepEqual(outcome, {
    ok: false,
    refused: [
      { agent: "a", why: "changed since recorded" },
      { agent: "b", why: "removed since recorded" },
    ],
  });
});

test("a renamed recorded file counts as removed", () => {
  const outcome = addLayer({ "a.yaml": "src/a.ts: any\n" }, { current: { "a.yml": "src/a.ts: any\n" }, changed: [], pending: [] });
  assert.deepEqual(outcome, { ok: false, refused: [{ agent: "a", why: "removed since recorded" }] });
});

test("a new top-level agent whose granting glob matches a changed file is refused", () => {
  const outcome = addLayer(
    { "a.yaml": "src/a.ts: any\n" },
    {
      current: { "a.yaml": "src/a.ts: any\n", "b.yaml": "src/b.ts: any\n", "c.d.yaml": "src/c.ts: any\n" },
      changed: ["src/b.ts"], pending: [],
    },
  );
  assert.deepEqual(outcome, {
    ok: false,
    refused: [
      { agent: "b", why: "matches changed file src/b.ts" },
      { agent: "c.d", why: "parent c has no scope file" },
    ],
  });
});

test("a new top-level agent adding a file inside a recorded agent's glob is refused", () => {
  const outcome = addLayer(
    { "a.yaml": "src/**: any\n" },
    { current: { "a.yaml": "src/**: any\n", "b.yaml": "src/new.ts:\n  add: true\n" }, changed: [], pending: [] },
  );
  assert.deepEqual(outcome, { ok: false, refused: [{ agent: "b", why: "overlaps a on src/new.ts" }] });
});

test("a child that reaches outside its new parent is refused, and its child is refused as parent refused", () => {
  const recorded = { "a.yaml": "src/a.ts:\n  edit: [x]\n" };
  const outcome = addLayer(recorded, {
    current: {
      "a.yaml": "src/a.ts:\n  edit: [x]\n",
      "a.b.yaml": "src/a.ts:\n  edit: [x, y]\n",
      "a.b.c.yaml": "src/a.ts:\n  edit: [x]\n",
    },
    changed: [], pending: [],
  });
  assert.deepEqual(outcome, {
    ok: false,
    refused: [
      { agent: "a.b", why: "reaches outside a: src/a.ts" },
      { agent: "a.b.c", why: "parent a.b refused" },
    ],
  });
});

test("a child of a new top-level agent is accepted when inside it", () => {
  const recorded = { "a.yaml": "src/**: any\n" };
  const outcome = addLayer(recorded, {
    current: { "a.yaml": "src/**: any\n", "d.yaml": "docs/**: any\n" },
    changed: ["src/a.ts"], pending: [],
  });
  assert.deepEqual(outcome, {
    ok: true,
    files: { "a.yaml": "src/**: any\n", "d.yaml": "docs/**: any\n" },
    added: ["d"],
  });
});

test("a child glob outside an empty parent file is refused", () => {
  const outcome = addLayer({ "a.yaml": "" }, { current: { "a.yaml": "", "a.b.yaml": "src/**: any\n" }, changed: [], pending: [] });
  assert.deepEqual(outcome, { ok: false, refused: [{ agent: "a.b", why: "reaches outside a: src/**" }] });
});

test("an agent name with an empty part is refused", () => {
  const outcome = addLayer({}, { current: { "a..b.yaml": "src/a.ts: any\n" }, changed: [], pending: [] });
  assert.deepEqual(outcome, { ok: false, refused: [{ agent: "a..b", why: "has an empty name part" }] });
});

test("an agent nested deeper than 10 levels is refused", () => {
  const name = Array.from({ length: 11 }, (_, index) => `n${index}`).join(".");
  const outcome = addLayer({}, { current: { [`${name}.yaml`]: "src/a.ts: any\n" }, changed: [], pending: [] });
  assert.deepEqual(outcome, { ok: false, refused: [{ agent: name, why: "nests deeper than 10 levels" }] });
});

test("recorded files that do not parse refuse new agents with scopes do not read", () => {
  const outcome = addLayer(
    { "a.yaml": "src/a.ts: [\n" },
    { current: { "a.yaml": "src/a.ts: [\n", "b.yaml": "src/b.ts: any\n" }, changed: [], pending: [] },
  );
  assert.deepEqual(outcome, { ok: false, refused: [{ agent: "b", why: "scopes do not read" }] });
});

test("added agents are sorted by name, parents before children", () => {
  const outcome = addLayer(
    { "a.yaml": "src/**: any\n" },
    {
      current: { "a.yaml": "src/**: any\n", "z.yaml": "zz/**: any\n", "a.c.yaml": "src/c/**: any\n", "a.b.yaml": "src/b/**: any\n" },
      changed: [], pending: [],
    },
  );
  assert.deepEqual(outcome, { ok: true, files: { "a.yaml": "src/**: any\n", "z.yaml": "zz/**: any\n", "a.c.yaml": "src/c/**: any\n", "a.b.yaml": "src/b/**: any\n" }, added: ["a.b", "a.c", "z"] });
});

test("refusalLine names each refused agent and the base", () => {
  assert.equal(
    refusalLine(
      [
        { agent: "a", why: "changed since recorded" },
        { agent: "b", why: "matches changed file src/b.ts" },
      ],
      { base, repo: "/home/you/shop" },
    ),
    "sarhad: scopes differ from the plan recorded on base 1a2b3c4d5e6f: a (changed since recorded); b (matches changed file src/b.ts); undo or narrow those scope changes, then run 'sarhad start /home/you/shop' again, or replace the plan with 'sarhad start --replan /home/you/shop'",
  );
  assert.equal(
    refusalLine([{ agent: "c.d", why: "parent c has no scope file" }], { base, repo: "/r" }),
    "sarhad: scopes differ from the plan recorded on base 1a2b3c4d5e6f: c.d (parent c has no scope file); undo or narrow those scope changes, then run 'sarhad start /r' again, or replace the plan with 'sarhad start --replan /r'",
  );
});

test("refusalLine quotes a repo path with a space so the printed command starts that repo", () => {
  assert.equal(
    refusalLine([{ agent: "a", why: "changed since recorded" }], { base, repo: "/w/my repo" }),
    "sarhad: scopes differ from the plan recorded on base 1a2b3c4d5e6f: a (changed since recorded); undo or narrow those scope changes, then run 'sarhad start '/w/my repo'' again, or replace the plan with 'sarhad start --replan '/w/my repo''",
  );
});

test("refusalLine suggests --keep-base when given flags", () => {
  assert.equal(
    refusalLine([{ agent: "a", why: "changed since recorded" }], { base, repo: "r", flags: "--keep-base " }),
    "sarhad: scopes differ from the plan recorded on base 1a2b3c4d5e6f: a (changed since recorded); undo or narrow those scope changes, then run 'sarhad start --keep-base r' again, or replace the plan with 'sarhad start --keep-base --replan r'",
  );
});

test("refusalLine says a removed scope file differs from the plan, not that it widens", () => {
  const line = refusalLine([{ agent: "fill-03", why: "removed since recorded" }], { base: "1a2b3c4d5e6f", repo: "r" });
  assert.equal(
    line,
    "sarhad: scopes differ from the plan recorded on base 1a2b3c4d5e6f: fill-03 (removed since recorded); undo or narrow those scope changes, then run 'sarhad start r' again, or replace the plan with 'sarhad start --replan r'",
  );
  assert.equal(line.includes("widen"), false);
});

test("addedLine lists added agents", () => {
  assert.equal(addedLine(["a.b", "a.c"], { base }), "scopes added to base 1a2b3c4d5e6f: a.b, a.c");
  assert.equal(addedLine(["d"], { base }), "scopes added to base 1a2b3c4d5e6f: d");
});

/**
 * A glob with no value grants nothing, so claims() gives it none of the file's <top-level> changes (imports, statements).
 * The layer still refuses a new top-level agent whose glob matches a changed file, granting or not.
 */
test("a new top-level agent whose rule-less glob matches a changed file is refused", () => {
  const recorded = { "a.yaml": "src/a.ts: any\n" };
  const current = { ...recorded, "z.yaml": "src/b.ts:\n" };
  const outcome = addLayer(recorded, { current, changed: ["src/b.ts"], pending: [] });
  if (outcome.ok) {
    const parsed = parseScopes(outcome.files);
    assert.ok(parsed.ok);
    const topLevel: Change = {
      file: "src/b.ts", path: "<top-level>", name: "<top-level>", top: "<top-level>", kind: "file", type: "added",
      exported: false, headerChanged: false, line: 0, fileCreated: false, newSuppressions: [], linesAdded: 0, linesRemoved: 0,
    };
    assert.deepEqual(claims(topLevel, parsed.scopes).agents, [], "the pending top-level edit to src/b.ts is now claimed by z");
  }
  assert.equal(outcome.ok, false);
});

/**
 * a may already change every file under src/, including ones not yet created. b's src/gen/** overlaps it on every
 * future file there, though no file under src/gen exists yet.
 */
test("a new top-level agent whose glob lies inside a recorded agent's glob is refused", () => {
  const recorded = { "a.yaml": "src/**: any\n" };
  const current = { ...recorded, "b.yaml": "src/gen/**: any\n" };
  const outcome = addLayer(recorded, { current, changed: [], pending: [] });
  assert.equal(outcome.ok, false);
});

test("a new child overlapping a recorded agent that is neither its ancestor nor its descendant is refused", () => {
  const recorded = { "a.yaml": "src/**: any\n", "a.c.yaml": "src/a.ts: any\n" };
  const outcome = addLayer(recorded, { current: { ...recorded, "a.b.yaml": "src/**: any\n" }, changed: [], pending: [] });
  assert.deepEqual(outcome, { ok: false, refused: [{ agent: "a.b", why: "overlaps a.c on src/**" }] });
});

/** A pending edit to `b` in src/b.ts, the shape check sees. */
const EDIT_B: Change = {
  file: "src/b.ts", path: "b", name: "b", top: "b", kind: "variable", type: "modified", exported: true, headerChanged: false,
  line: 1, fileCreated: false, newSuppressions: [], linesAdded: 1, linesRemoved: 1,
};

test("a new child whose arrival leaves a recorded leaf's changed file unclaimed is refused", () => {
  const recorded = { "a.yaml": "src/**: any\n" };
  const outcome = addLayer(recorded, { current: { ...recorded, "a.b.yaml": "src/a.ts: any\n" }, changed: ["src/b.ts"], pending: [EDIT_B] });
  assert.deepEqual(outcome, { ok: false, refused: [{ agent: "a.b", why: "leaves src/b.ts unclaimed" }] });
});

test("a new child granting a recorded leaf's changed file less than the leaf did is refused", () => {
  const recorded = { "a.yaml": "src/**: any\n" };
  const outcome = addLayer(recorded, { current: { ...recorded, "a.b.yaml": "src/b.ts:\n  append: true\n" }, changed: ["src/b.ts"], pending: [EDIT_B] });
  assert.deepEqual(outcome, { ok: false, refused: [{ agent: "a.b", why: "leaves src/b.ts unclaimed" }] });
});

test("a changed file left to a recorded leaf with a narrower rule refuses the child that made its claimer a container", () => {
  const recorded = { "a.yaml": "src/**: any\n", "b.yaml": "src/b.ts: {}\n" };
  const outcome = addLayer(recorded, { current: { ...recorded, "a.c.yaml": "src/a.ts: any\n" }, changed: ["src/b.ts"], pending: [EDIT_B] });
  assert.deepEqual(outcome, { ok: false, refused: [{ agent: "a.c", why: "leaves src/b.ts unclaimed" }] });
});

test("a new child granting a recorded leaf's changed file in full is added", () => {
  const recorded = { "a.yaml": "src/**: any\n" };
  const current = { ...recorded, "a.b.yaml": "src/b.ts: any\n" };
  assert.deepEqual(addLayer(recorded, { current, changed: ["src/b.ts"], pending: [EDIT_B] }), { ok: true, files: current, added: ["a.b"] });
});

test("a new child whose edit list covers the pending edit is added", () => {
  const recorded = { "a.yaml": "src/**: any\n" };
  const current = { ...recorded, "a.b.yaml": "src/b.ts:\n  edit: [b]\n" };
  assert.deepEqual(addLayer(recorded, { current, changed: ["src/b.ts"], pending: [EDIT_B] }), { ok: true, files: current, added: ["a.b"] });
});
