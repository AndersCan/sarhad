import assert from "node:assert/strict";
import { test } from "node:test";
import { addGranted, addPrefixes, parseAdd } from "./add.ts";

const options = { glob: "src/a.ts", fileName: "a.yaml" };

test("a non-string item in a list is reported as a shape error, even after a bad pattern", () => {
  assert.deepEqual(parseAdd(["no?*", 3], options), {
    ok: false,
    message: 'scope "src/a.ts" in .scopes/a.yaml: add must be true, false, or name patterns such as "total*"',
  });
});

test("an empty string add is rejected as a pattern", () => {
  assert.deepEqual(parseAdd("", options), {
    ok: false,
    message: 'scope "src/a.ts" in .scopes/a.yaml: add pattern "" must be a name or a name start followed by one * (such as "total" or "total*")',
  });
});

test("a number zero add is rejected, not read as false", () => {
  assert.deepEqual(parseAdd(0, options), {
    ok: false,
    message: 'scope "src/a.ts" in .scopes/a.yaml: add must be true, false, or name patterns such as "total*"',
  });
});

test("a rule with add true and a name start still lists the empty name start first", () => {
  assert.deepEqual(addPrefixes({ add: true, append: false, addPrefixes: ["total"] }), ["", "total"]);
});

test("a child add is not granted when the parent has append but no add", () => {
  assert.equal(addGranted({ add: true, append: false }, { parent: { add: false, append: true } }), false);
});

test("a child append is granted by a parent add even without a parent append", () => {
  assert.equal(addGranted({ add: false, append: true }, { parent: { add: true, append: false } }), true);
});

test("a child name start is granted by a parent with add true", () => {
  assert.equal(
    addGranted({ add: false, append: false, addPrefixes: ["total"] }, { parent: { add: true, append: false } }),
    true,
  );
});

test("a plain yes add (read as a string under YAML 1.2) is a shape error, not the exact name yes", () => {
  assert.deepEqual(parseAdd("yes", { ...options, plainWord: true }), {
    ok: false,
    message: 'scope "src/a.ts" in .scopes/a.yaml: add must be true, false, or name patterns such as "total*"',
  });
});
