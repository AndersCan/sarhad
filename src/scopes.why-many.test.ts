import { claims, parseScopes } from "./scopes.ts";
import assert from "node:assert/strict";
import { diffChanges } from "./diff.ts";
import { test } from "node:test";

const ZERO_BEFORE = "export function zero() {\n  return 0;\n}\n";
const ZERO_AFTER = "export function zero() {\n  return 1;\n}\n";
const TAX_AFTER = `${ZERO_BEFORE}export function tax() {\n  return 2;\n}\n`;

function scopesOf(files: Record<string, string>) {
  const parsed = parseScopes(files);
  assert.equal(parsed.ok, true);
  return parsed.ok ? parsed.scopes : [];
}

interface ChangeNamedOptions {
  before: string;
  after: string;
}

async function changeNamed(path: string, options: ChangeNamedOptions) {
  const changes = await diffChanges([{ file: "src/money.ts", before: options.before, after: options.after }]);
  const change = changes.find((c) => c.path === path);
  assert.ok(change, `no change for ${path}`);
  return change;
}

test("sarhad#354: two agents refusing an edit name every refusing agent", async () => {
  const zero = await changeNamed("zero", { before: ZERO_BEFORE, after: ZERO_AFTER });
  const verdict = claims(zero, scopesOf({
    "fill-02.yaml": "src/money.ts:\n  edit: [add]\n",
    "fill-03.yaml": "src/money.ts:\n  edit: [format]\n",
  }));
  assert.deepEqual(verdict.agents, []);
  assert.equal(verdict.why, "zero in no agent's edit list (fill-02, fill-03)");
});

test("sarhad#354: one agent with two globs on the file keeps the single-agent text", async () => {
  const zero = await changeNamed("zero", { before: ZERO_BEFORE, after: ZERO_AFTER });
  const verdict = claims(zero, scopesOf({
    "fill-02.yaml": "src/money.ts:\n  edit: [add]\nsrc/**:\n  edit: [format]\n",
  }));
  assert.deepEqual(verdict.agents, []);
  assert.equal(verdict.why, "zero not in fill-02's edit list");
});

test("sarhad#354: five refusing agents show three names and a count", async () => {
  const zero = await changeNamed("zero", { before: ZERO_BEFORE, after: ZERO_AFTER });
  const verdict = claims(zero, scopesOf({
    "e.yaml": "src/money.ts:\n  edit: [add]\n",
    "a.yaml": "src/money.ts:\n  edit: [add]\n",
    "d.yaml": "src/money.ts:\n  edit: [add]\n",
    "b.yaml": "src/money.ts:\n  edit: [add]\n",
    "c.yaml": "src/money.ts:\n  edit: [add]\n",
  }));
  assert.deepEqual(verdict.agents, []);
  assert.equal(verdict.why, "zero in no agent's edit list (a, b, c, +2 more)");
});

test("sarhad#354: a new name matching no agent's add patterns names every agent", async () => {
  const tax = await changeNamed("tax", { before: ZERO_BEFORE, after: TAX_AFTER });
  const verdict = claims(tax, scopesOf({
    "fill-02.yaml": "src/money.ts:\n  add: [\"add*\"]\n",
    "fill-03.yaml": "src/money.ts:\n  add: [\"fmt*\"]\n",
  }));
  assert.deepEqual(verdict.agents, []);
  assert.equal(verdict.why, "tax matches no agent's add patterns (fill-02, fill-03)");
});

test("sarhad#354: an edit refusal and an append-only refusal are joined in kind order", async () => {
  const zero = await changeNamed("zero", { before: ZERO_BEFORE, after: ZERO_AFTER });
  const verdict = claims(zero, scopesOf({
    "fill-02.yaml": "src/money.ts:\n  edit: [add]\n",
    "fill-03.yaml": "src/money.ts: append\n",
  }));
  assert.deepEqual(verdict.agents, []);
  assert.equal(verdict.why, "zero not in fill-02's edit list; scope is append-only");
});
