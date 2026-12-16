import assert from "node:assert/strict";
import { test } from "node:test";
import { type PlanHint, planHintLine } from "./plan-hint.ts";

const hint: PlanHint = {
  file: "src/cart.ts",
  agent: "fill-cart",
  scopeFile: "fill-cart.yaml",
  action: "set",
  edit: ["total", "Line"],
  add: ["sumCents*"],
  entry: 'src/cart.ts: { edit: [total, Line], add: ["sumCents*"] }',
};

// planHintLine: keepBase true names the keep-base replan.
test("planHintLine names --keep-base --replan when keepBase is true", () => {
  assert.equal(
    planHintLine(hint, { repo: "/r", keepBase: true }),
    "  plan hint (planner only; an editing agent must not edit .scopes or run start): if fill-cart's recorded scope was too narrow, set src/cart.ts: { edit: [total, Line], add: [\"sumCents*\"] } in .scopes/fill-cart.yaml, then run 'sarhad start --keep-base --replan /r'",
  );
});

// planHintLine: keepBase false is the same as no option.
test("planHintLine with keepBase false equals the no-option string", () => {
  assert.equal(planHintLine(hint, { repo: "/r", keepBase: false }), planHintLine(hint, { repo: "/r" }));
});
