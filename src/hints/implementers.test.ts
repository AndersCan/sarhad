import assert from "node:assert/strict";
import { implementsType } from "./implementers.ts";
import { test } from "node:test";

const IMPLEMENTING: Record<string, string> = {
  "by its own name": "class Cart implements Options {}",
  "beside another type": "class Cart implements Other, Options {}",
  "with type arguments": "class Cart implements Options<string> {}",
  "through a namespace": 'import type * as types from "./types.js";\nclass Cart implements types.Options {}',
  "through an import alias": 'import type { Options as CartOptions } from "./types.js";\nclass Cart implements CartOptions {}',
  "through an inline type alias": 'import { type Options as CartOptions } from "./types.js";\nexport default class implements CartOptions {}',
};

for (const [how, text] of Object.entries(IMPLEMENTING)) {
  test(`a class that implements the type ${how} is found`, async () => {
    assert.equal(await implementsType("src/cart.ts", { text, name: "Options" }), true);
  });
}

const OTHER: Record<string, string> = {
  "only uses it": "class Cart implements Other { options: Options; }",
  "implements a longer name": "class Cart implements OptionsList {}",
  "takes it as a type argument": "class Cart implements List<Options> {}",
  "names it in a comment": "// implements Options\nclass Cart {}",
};

for (const [how, text] of Object.entries(OTHER)) {
  test(`a class that ${how} is not an implementer`, async () => {
    assert.equal(await implementsType("src/cart.ts", { text, name: "Options" }), false);
  });
}

test("a name that starts with $ is found, in a file with a grammar and in one without", async () => {
  const text = "class Cart implements $Options {}";
  assert.equal(await implementsType("src/cart.ts", { text, name: "$Options" }), true);
  assert.equal(await implementsType("src/Cart.vue", { text, name: "$Options" }), true);
});
