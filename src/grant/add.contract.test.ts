import assert from "node:assert/strict";
import { test } from "node:test";
import { addGranted, addPrefixes, parseAdd } from "./add.ts";

const options = { glob: "src/a.ts", fileName: "a.yaml" };

// parseAdd

test("an add of undefined, null or false reads as add false", () => {
  assert.deepEqual(parseAdd(undefined, options), { ok: true, add: false });
  assert.deepEqual(parseAdd(JSON.parse("null"), options), { ok: true, add: false });
  assert.deepEqual(parseAdd(false, options), { ok: true, add: false });
});

test("an add of true reads as add true", () => {
  assert.deepEqual(parseAdd(true, options), { ok: true, add: true });
});

test("a string add is read as a list holding that one string", () => {
  assert.deepEqual(parseAdd("total*", options), { ok: true, add: false, addPrefixes: ["total"] });
  assert.deepEqual(parseAdd("total", options), {
    ok: false,
    message: 'scope "src/a.ts" in .scopes/a.yaml: add pattern "total" must be a name start followed by one * (such as "total*")',
  });
});

test("a list of name patterns reads each without its star, in order", () => {
  assert.deepEqual(parseAdd(["total*", "a*", "tot*"], options), {
    ok: true,
    add: false,
    addPrefixes: ["total", "a", "tot"],
  });
});

test("a pattern of one name character followed by one star is accepted", () => {
  assert.deepEqual(parseAdd(["a*"], options), { ok: true, add: false, addPrefixes: ["a"] });
});

test("a repeated pattern is dropped, keeping its first place in order", () => {
  assert.deepEqual(parseAdd(["total*", "tot*", "total*"], options), {
    ok: true,
    add: false,
    addPrefixes: ["total", "tot"],
  });
});

test("an empty list reads as add false with no addPrefixes key", () => {
  assert.deepEqual(parseAdd([], options), { ok: true, add: false });
});

test("a pattern with no name character before its star is rejected", () => {
  assert.deepEqual(parseAdd(["*"], options), {
    ok: false,
    message: 'scope "src/a.ts" in .scopes/a.yaml: add pattern "*" must be a name start followed by one * (such as "total*")',
  });
});

test("an empty pattern is rejected", () => {
  assert.deepEqual(parseAdd([""], options), {
    ok: false,
    message: 'scope "src/a.ts" in .scopes/a.yaml: add pattern "" must be a name start followed by one * (such as "total*")',
  });
});

test("a pattern containing a question mark is rejected", () => {
  assert.deepEqual(parseAdd(["no?*"], options), {
    ok: false,
    message: 'scope "src/a.ts" in .scopes/a.yaml: add pattern "no?*" must be a name start followed by one * (such as "total*")',
  });
});

test("a pattern containing whitespace is rejected", () => {
  assert.deepEqual(parseAdd(["bad name*"], options), {
    ok: false,
    message: 'scope "src/a.ts" in .scopes/a.yaml: add pattern "bad name*" must be a name start followed by one * (such as "total*")',
  });
});

test("a pattern with a star that is not its last character is rejected", () => {
  assert.deepEqual(parseAdd(["tot*al"], options), {
    ok: false,
    message: 'scope "src/a.ts" in .scopes/a.yaml: add pattern "tot*al" must be a name start followed by one * (such as "total*")',
  });
});

test("a pattern without a star as its last character is rejected", () => {
  assert.deepEqual(parseAdd(["total"], options), {
    ok: false,
    message: 'scope "src/a.ts" in .scopes/a.yaml: add pattern "total" must be a name start followed by one * (such as "total*")',
  });
});

test("the first invalid pattern in the list is the one reported", () => {
  assert.deepEqual(parseAdd(["total*", "no?*", "bad name*"], options), {
    ok: false,
    message: 'scope "src/a.ts" in .scopes/a.yaml: add pattern "no?*" must be a name start followed by one * (such as "total*")',
  });
});

test("a number add is rejected with the add must be true, false, or name patterns message", () => {
  assert.deepEqual(parseAdd(5, options), {
    ok: false,
    message: 'scope "src/a.ts" in .scopes/a.yaml: add must be true, false, or name patterns such as "total*"',
  });
});

test("a mapping add is rejected with the add must be true, false, or name patterns message", () => {
  assert.deepEqual(parseAdd({ add: true }, options), {
    ok: false,
    message: 'scope "src/a.ts" in .scopes/a.yaml: add must be true, false, or name patterns such as "total*"',
  });
});

test("a Map add is rejected with the add must be true, false, or name patterns message", () => {
  assert.deepEqual(parseAdd(new Map([["add", true]]), options), {
    ok: false,
    message: 'scope "src/a.ts" in .scopes/a.yaml: add must be true, false, or name patterns such as "total*"',
  });
});

test("a Date add is rejected with the add must be true, false, or name patterns message", () => {
  assert.deepEqual(parseAdd(new Date("2026-01-01T00:00:00Z"), options), {
    ok: false,
    message: 'scope "src/a.ts" in .scopes/a.yaml: add must be true, false, or name patterns such as "total*"',
  });
});

test("a list holding a non-string is rejected with the add must be true, false, or name patterns message", () => {
  assert.deepEqual(parseAdd(["total*", 3], options), {
    ok: false,
    message: 'scope "src/a.ts" in .scopes/a.yaml: add must be true, false, or name patterns such as "total*"',
  });
});

// addPrefixes

test("a rule with add true has the empty name start alone", () => {
  assert.deepEqual(addPrefixes({ add: true, append: false }), [""]);
});

test("a rule with append true has the empty name start alone", () => {
  assert.deepEqual(addPrefixes({ add: false, append: true }), [""]);
});

test("a rule with add and append has the empty name start first, then its prefixes in order", () => {
  assert.deepEqual(addPrefixes({ add: true, append: true, addPrefixes: ["total", "tot"] }), ["", "total", "tot"]);
});

test("a rule with append only lists its prefixes after the empty name start", () => {
  assert.deepEqual(addPrefixes({ add: false, append: true, addPrefixes: ["total"] }), ["", "total"]);
});

test("a repeated name start is listed once", () => {
  assert.deepEqual(addPrefixes({ add: true, append: false, addPrefixes: ["total", "tot", "total"] }), ["", "total", "tot"]);
});

test("a rule with neither add nor append and no addPrefixes has no name starts", () => {
  assert.deepEqual(addPrefixes({ add: false, append: false }), []);
});

// addGranted

test("a child add is granted when the parent add is true", () => {
  assert.equal(addGranted({ add: true, append: false }, { parent: { add: true, append: false } }), true);
});

test("a child add is not granted by a parent append alone", () => {
  assert.equal(addGranted({ add: true, append: false }, { parent: { add: false, append: true } }), false);
});

test("a child append is granted by a parent add", () => {
  assert.equal(addGranted({ add: false, append: true }, { parent: { add: true, append: false } }), true);
});

test("a child append is granted by a parent append", () => {
  assert.equal(addGranted({ add: false, append: true }, { parent: { add: false, append: true } }), true);
});

test("a child append is not granted by a parent with neither add nor append", () => {
  assert.equal(addGranted({ add: false, append: true }, { parent: { add: false, append: false } }), false);
});

test("a child with no add right is granted by any parent", () => {
  assert.equal(addGranted({ add: false, append: false }, { parent: { add: false, append: false } }), true);
});

test("a child name start is granted when a parent name start is equal to it", () => {
  assert.equal(
    addGranted({ add: false, append: false, addPrefixes: ["total"] }, { parent: { add: false, append: false, addPrefixes: ["total"] } }),
    true,
  );
});

test("a child name start is granted when a parent name start is a prefix of it", () => {
  assert.equal(
    addGranted({ add: false, append: false, addPrefixes: ["total"] }, { parent: { add: false, append: false, addPrefixes: ["tot"] } }),
    true,
  );
});

test("a child name start is granted by the empty name start that a parent append gives", () => {
  assert.equal(
    addGranted({ add: false, append: true, addPrefixes: ["total"] }, { parent: { add: false, append: true } }),
    true,
  );
});

/**
 * UNDECIDED: addPrefixes({ add: false, append: false, addPrefixes: ["total"] }) is [] or ["total"]: the contract's
 * "no add right -> []" does not say whether a rule with name starts has an add right.
 * UNDECIDED: addGranted of a child with add false, append false and a name start no parent name start covers:
 * granted or not, for the same reason.
 */
