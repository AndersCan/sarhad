import { strict as assert } from "node:assert";
import { test } from "node:test";
import { colourLine, type Paint } from "./colour.ts";

/** Marks each painted span as <format>text</>, so a test can see what got which colour. */
function paint(...[format, text]: Parameters<Paint>): string {
  const formats = [format].flat();
  const name = formats.join("+");
  return `<${name}>${text}</>`;
}

test("a CREEP row colours its mark-free flag red and bold, and keeps the columns", () => {
  const row = "  ~ main               body +1/-1         CREEP (no scope claims it)";
  assert.equal(colourLine(row, { paint }), "  ~ main               body +1/-1         <red+bold>CREEP (no scope claims it)</>");
});

test("marks are coloured by what happened to the entity", () => {
  const rows = ["  + applyDiscount      new", "  - old                deleted", "  ! Options            sig", "  > run                renamed from go"];
  assert.deepEqual(
    rows.map((row) => colourLine(row, { paint })),
    ["  <green>+</> applyDiscount      new", "  <red>-</> old                deleted", "  <yellow>!</> Options            sig", "  <cyan>></> run                renamed from go"],
  );
});

test("an OVERLAP flag is yellow", () => {
  assert.equal(colourLine("  ~ total              body +2/-1         OVERLAP (a, b)", { paint }), "  ~ total              body +2/-1         <yellow>OVERLAP (a, b)</>");
});

test("the result line is green when clean and red otherwise", () => {
  assert.deepEqual(
    ["result: clean; 3 changes since base abc", "result: 1 CREEP, 0 new errors", "result: 1 ERROR, 0 WARN"].map((line) => colourLine(line, { paint })),
    ["<green>result: clean; 3 changes since base abc</>", "<red+bold>result: 1 CREEP, 0 new errors</>", "<red+bold>result: 1 ERROR, 0 WARN</>"],
  );
});

test("finding levels, api lines and compiler counts get their own colour", () => {
  assert.deepEqual(
    ["ERROR src/a.ts: two scopes", "WARN slow plugin", "      api: a → b", "tsc: +0 errors  (60 ms)", "tsc: +2 errors  src/a.ts:3 TS2322  (60 ms)", "src/app.ts"].map((line) => colourLine(line, { paint })),
    ["<red+bold>ERROR</> src/a.ts: two scopes", "<yellow>WARN</> slow plugin", "<dim>      api: a → b</>", "<dim>tsc: +0 errors  (60 ms)</>", "<red>tsc: +2 errors  src/a.ts:3 TS2322  (60 ms)</>", "src/app.ts"],
  );
});
