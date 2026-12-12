// Acceptance tests for askServer, written from the contract in its doc comment in ./callers.ts.
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { test } from "node:test";
import { askServer } from "./callers.ts";
import { fakeSession } from "./fake-session.ts";

interface Position {
  line: number;
  character: number;
}

interface DidOpenOptions {
  languageId: string;
  text: string;
}

interface Replies {
  references?: unknown;
  prepare?: unknown;
  incoming?: unknown;
}

const jsonNull: unknown = JSON.parse("null");

const declaration = "/repo/src/store.ts";
const caller = "/repo/src/cart.tsx";
const declarationUri = pathToFileURL(declaration).href;
const callerUri = pathToFileURL(caller).href;
const storeText = "\n\nexport function total() {}\n";
const cartText = "total();\n";
const files = [
  { path: declaration, text: storeText },
  { path: caller, text: cartText },
];
const nameAt: Position = { line: 2, character: 16 };
const otherAt: Position = { line: 6, character: 6 };

const totalItem = {
  name: "total",
  kind: 12,
  uri: declarationUri,
  range: { start: { line: 2, character: 0 }, end: { line: 2, character: 27 } },
  selectionRange: { start: { line: 2, character: 16 }, end: { line: 2, character: 21 } },
};
const sumItem = {
  name: "sum",
  kind: 12,
  uri: declarationUri,
  range: { start: { line: 6, character: 0 }, end: { line: 6, character: 14 } },
  selectionRange: { start: { line: 6, character: 6 }, end: { line: 6, character: 9 } },
};

function didOpen(uri: string, options: DidOpenOptions) {
  return {
    kind: "notify",
    method: "textDocument/didOpen",
    params: { textDocument: { uri, languageId: options.languageId, version: 1, text: options.text } },
  };
}
const storeOpen = didOpen(declarationUri, { languageId: "typescript", text: storeText });
const cartOpen = didOpen(callerUri, { languageId: "typescriptreact", text: cartText });

function refRequest(position: Position) {
  return {
    kind: "request",
    method: "textDocument/references",
    params: { textDocument: { uri: declarationUri }, position, context: { includeDeclaration: true } },
  };
}
function prepareRequest(position: Position) {
  return { kind: "request", method: "textDocument/prepareCallHierarchy", params: { textDocument: { uri: declarationUri }, position } };
}
function incomingRequest(item: unknown) {
  return { kind: "request", method: "callHierarchy/incomingCalls", params: { item } };
}

// The request's params, read back as plain JSON.
function positionOf(params: unknown): Position {
  const sent: { position: Position } = JSON.parse(JSON.stringify(params));
  return sent.position;
}
function itemNameOf(params: unknown): string {
  const sent: { item: { name: string } } = JSON.parse(JSON.stringify(params));
  return sent.item.name;
}

// Each reply is the answer itself, or a function of the request's params that returns it.
function answerWith(replies: Replies) {
  return function answer(...call: [string, unknown]): unknown {
    const [method, params] = call;
    const reply =
      method === "textDocument/references" ? replies.references
      : method === "textDocument/prepareCallHierarchy" ? replies.prepare
      : method === "callHierarchy/incomingCalls" ? replies.incoming
      : undefined;
    return typeof reply === "function" ? reply(params) : reply;
  };
}

function refElement(uri: string, start: Position) {
  return { uri, range: { start, end: { line: start.line, character: start.character + 5 } } };
}

test("sends one didOpen per file, in the order given, with version 1 and the file text", async () => {
  const fake = fakeSession({ answer: answerWith({}) });
  await askServer(fake.session, { files, path: declaration, positions: [] });
  assert.deepEqual(fake.calls, [storeOpen, cartOpen]);
});

test("with no positions, returns empty references and calls and does not close the session", async () => {
  const fake = fakeSession({ answer: answerWith({}) });
  const result = await askServer(fake.session, { files, path: declaration, positions: [] });
  assert.deepEqual({ result, calls: fake.calls }, {
    result: { references: [], calls: [] },
    calls: [storeOpen, cartOpen],
  });
});

test("languageId is typescript for a path ending in .ts", async () => {
  const fake = fakeSession({ answer: answerWith({}) });
  await askServer(fake.session, { files: [{ path: declaration, text: storeText }], path: declaration, positions: [] });
  assert.deepEqual(fake.calls, [storeOpen]);
});

test("languageId is typescriptreact for a path ending in .tsx", async () => {
  const fake = fakeSession({ answer: answerWith({}) });
  await askServer(fake.session, { files: [{ path: caller, text: cartText }], path: caller, positions: [] });
  assert.deepEqual(fake.calls, [cartOpen]);
});

test("languageId is typescript for a path ending in .js, which is neither .ts nor .tsx", async () => {
  const fake = fakeSession({ answer: answerWith({}) });
  await askServer(fake.session, { files: [{ path: "/repo/src/legacy.js", text: "" }], path: "/repo/src/legacy.js", positions: [] });
  assert.deepEqual(fake.calls, [didOpen("file:///repo/src/legacy.js", { languageId: "typescript", text: "" })]);
});

test("the didOpen uri is pathToFileURL of the path, so a space in it becomes %20", async () => {
  const fake = fakeSession({ answer: answerWith({}) });
  await askServer(fake.session, { files: [{ path: "/repo/my store/store.ts", text: "" }], path: "/repo/my store/store.ts", positions: [] });
  assert.deepEqual(fake.calls, [didOpen("file:///repo/my%20store/store.ts", { languageId: "typescript", text: "" })]);
});

test("sends every didOpen before the first references request", async () => {
  const fake = fakeSession({ answer: answerWith({ references: [], prepare: [] }) });
  const result = await askServer(fake.session, { files, path: declaration, positions: [nameAt] });
  assert.deepEqual({ result, calls: fake.calls }, {
    result: { references: [], calls: [] },
    calls: [storeOpen, cartOpen, refRequest(nameAt), prepareRequest(nameAt)],
  });
});

test("for one position, sends references, then prepareCallHierarchy, then one incomingCalls per prepare element in order", async () => {
  const fake = fakeSession({ answer: answerWith({ references: [], prepare: [totalItem, sumItem], incoming: [] }) });
  const result = await askServer(fake.session, { files, path: declaration, positions: [nameAt] });
  assert.deepEqual({ result, calls: fake.calls }, {
    result: { references: [], calls: [] },
    calls: [
      storeOpen,
      cartOpen,
      refRequest(nameAt),
      prepareRequest(nameAt),
      incomingRequest(totalItem),
      incomingRequest(sumItem),
    ],
  });
});

test("takes positions in the order given, finishing one position's requests before the next position's", async () => {
  const fake = fakeSession({
    answer: answerWith({
      references: [],
      prepare: (params: unknown) => (positionOf(params).line === nameAt.line ? [totalItem] : []),
      incoming: [],
    }),
  });
  const result = await askServer(fake.session, { files, path: declaration, positions: [nameAt, otherAt] });
  assert.deepEqual({ result, calls: fake.calls }, {
    result: { references: [], calls: [] },
    calls: [
      storeOpen,
      cartOpen,
      refRequest(nameAt),
      prepareRequest(nameAt),
      incomingRequest(totalItem),
      refRequest(otherAt),
      prepareRequest(otherAt),
    ],
  });
});

test("a references answer of undefined makes the result undefined and sends no later request", async () => {
  const fake = fakeSession({ answer: answerWith({ references: undefined }) });
  const result = await askServer(fake.session, { files, path: declaration, positions: [nameAt, otherAt] });
  assert.deepEqual({ result, calls: fake.calls }, {
    result: undefined,
    calls: [storeOpen, cartOpen, refRequest(nameAt)],
  });
});

test("a prepareCallHierarchy answer of undefined makes the result undefined and sends no later request", async () => {
  const fake = fakeSession({ answer: answerWith({ references: [], prepare: undefined }) });
  const result = await askServer(fake.session, { files, path: declaration, positions: [nameAt, otherAt] });
  assert.deepEqual({ result, calls: fake.calls }, {
    result: undefined,
    calls: [storeOpen, cartOpen, refRequest(nameAt), prepareRequest(nameAt)],
  });
});

test("an incomingCalls answer of undefined makes the result undefined and sends no later request", async () => {
  const fake = fakeSession({ answer: answerWith({ references: [], prepare: [totalItem, sumItem], incoming: undefined }) });
  const result = await askServer(fake.session, { files, path: declaration, positions: [nameAt, otherAt] });
  assert.deepEqual({ result, calls: fake.calls }, {
    result: undefined,
    calls: [storeOpen, cartOpen, refRequest(nameAt), prepareRequest(nameAt), incomingRequest(totalItem)],
  });
});

test("a references answer of null adds no site", async () => {
  const fake = fakeSession({ answer: answerWith({ references: jsonNull, prepare: [] }) });
  const result = await askServer(fake.session, { files, path: declaration, positions: [nameAt] });
  assert.deepEqual({ result, calls: fake.calls }, {
    result: { references: [], calls: [] },
    calls: [storeOpen, cartOpen, refRequest(nameAt), prepareRequest(nameAt)],
  });
});

test("a references answer that is not an array adds no site", async () => {
  const fake = fakeSession({ answer: answerWith({ references: refElement(declarationUri, nameAt), prepare: [] }) });
  const result = await askServer(fake.session, { files, path: declaration, positions: [nameAt] });
  assert.deepEqual({ result, calls: fake.calls }, {
    result: { references: [], calls: [] },
    calls: [storeOpen, cartOpen, refRequest(nameAt), prepareRequest(nameAt)],
  });
});

test("a references element becomes a site with its uri exactly as the server wrote it and its range start", async () => {
  const written = "file:///repo/src/%73tore.ts";
  const fake = fakeSession({ answer: answerWith({ references: [refElement(written, nameAt)], prepare: [] }) });
  const result = await askServer(fake.session, { files, path: declaration, positions: [nameAt] });
  assert.deepEqual(result, { references: [{ uri: written, line: 2, character: 16 }], calls: [] });
});

test("keeps a references element whose start line and start character are both zero", async () => {
  const fake = fakeSession({ answer: answerWith({ references: [refElement(declarationUri, { line: 0, character: 0 })], prepare: [] }) });
  const result = await askServer(fake.session, { files, path: declaration, positions: [nameAt] });
  assert.deepEqual(result, { references: [{ uri: declarationUri, line: 0, character: 0 }], calls: [] });
});

test("skips a references element whose start line is negative", async () => {
  const fake = fakeSession({
    answer: answerWith({
      references: [refElement(declarationUri, { line: -1, character: 4 }), refElement(declarationUri, { line: 3, character: 4 })],
      prepare: [],
    }),
  });
  const result = await askServer(fake.session, { files, path: declaration, positions: [nameAt] });
  assert.deepEqual(result, { references: [{ uri: declarationUri, line: 3, character: 4 }], calls: [] });
});

test("skips a references element whose start line is not an integer", async () => {
  const fake = fakeSession({
    answer: answerWith({
      references: [refElement(declarationUri, { line: 2.5, character: 4 }), refElement(declarationUri, { line: 4, character: 4 })],
      prepare: [],
    }),
  });
  const result = await askServer(fake.session, { files, path: declaration, positions: [nameAt] });
  assert.deepEqual(result, { references: [{ uri: declarationUri, line: 4, character: 4 }], calls: [] });
});

test("skips a references element whose start character is a string", async () => {
  const stringCharacter = { uri: declarationUri, range: { start: { line: 1, character: "4" } } };
  const fake = fakeSession({ answer: answerWith({ references: [stringCharacter, refElement(declarationUri, { line: 4, character: 4 })], prepare: [] }) });
  const result = await askServer(fake.session, { files, path: declaration, positions: [nameAt] });
  assert.deepEqual(result, { references: [{ uri: declarationUri, line: 4, character: 4 }], calls: [] });
});

test("skips a references element whose start character is negative", async () => {
  const fake = fakeSession({
    answer: answerWith({
      references: [refElement(declarationUri, { line: 1, character: -1 }), refElement(declarationUri, { line: 4, character: 4 })],
      prepare: [],
    }),
  });
  const result = await askServer(fake.session, { files, path: declaration, positions: [nameAt] });
  assert.deepEqual(result, { references: [{ uri: declarationUri, line: 4, character: 4 }], calls: [] });
});

test("skips a references element whose uri is not a string", async () => {
  const fake = fakeSession({
    answer: answerWith({
      references: [{ uri: 7, range: { start: { line: 1, character: 4 } } }, refElement(declarationUri, { line: 4, character: 4 })],
      prepare: [],
    }),
  });
  const result = await askServer(fake.session, { files, path: declaration, positions: [nameAt] });
  assert.deepEqual(result, { references: [{ uri: declarationUri, line: 4, character: 4 }], calls: [] });
});

test("skips a references element with no range start", async () => {
  const noStart = { uri: declarationUri, range: { end: { line: 1, character: 4 } } };
  const fake = fakeSession({ answer: answerWith({ references: [noStart, refElement(declarationUri, { line: 4, character: 4 })], prepare: [] }) });
  const result = await askServer(fake.session, { files, path: declaration, positions: [nameAt] });
  assert.deepEqual(result, { references: [{ uri: declarationUri, line: 4, character: 4 }], calls: [] });
});

test("a prepareCallHierarchy answer of null sends no incomingCalls and keeps the references sites", async () => {
  const fake = fakeSession({ answer: answerWith({ references: [refElement(declarationUri, nameAt)], prepare: jsonNull }) });
  const result = await askServer(fake.session, { files, path: declaration, positions: [nameAt] });
  assert.deepEqual({ result, calls: fake.calls }, {
    result: { references: [{ uri: declarationUri, line: 2, character: 16 }], calls: [] },
    calls: [storeOpen, cartOpen, refRequest(nameAt), prepareRequest(nameAt)],
  });
});

test("a prepareCallHierarchy answer that is an empty array sends no incomingCalls", async () => {
  const fake = fakeSession({ answer: answerWith({ references: [refElement(declarationUri, nameAt)], prepare: [] }) });
  const result = await askServer(fake.session, { files, path: declaration, positions: [nameAt] });
  assert.deepEqual({ result, calls: fake.calls }, {
    result: { references: [{ uri: declarationUri, line: 2, character: 16 }], calls: [] },
    calls: [storeOpen, cartOpen, refRequest(nameAt), prepareRequest(nameAt)],
  });
});

test("a prepareCallHierarchy answer that is not an array sends no incomingCalls", async () => {
  const fake = fakeSession({ answer: answerWith({ references: [], prepare: totalItem }) });
  const result = await askServer(fake.session, { files, path: declaration, positions: [nameAt] });
  assert.deepEqual({ result, calls: fake.calls }, {
    result: { references: [], calls: [] },
    calls: [storeOpen, cartOpen, refRequest(nameAt), prepareRequest(nameAt)],
  });
});

test("an incomingCalls answer of null adds no call site", async () => {
  const fake = fakeSession({ answer: answerWith({ references: [], prepare: [totalItem], incoming: jsonNull }) });
  const result = await askServer(fake.session, { files, path: declaration, positions: [nameAt] });
  assert.deepEqual({ result, calls: fake.calls }, {
    result: { references: [], calls: [] },
    calls: [storeOpen, cartOpen, refRequest(nameAt), prepareRequest(nameAt), incomingRequest(totalItem)],
  });
});

test("an incomingCalls answer that is not an array adds no call site", async () => {
  const notArray = { from: { uri: callerUri }, fromRanges: [{ start: { line: 4, character: 2 }, end: { line: 4, character: 7 } }] };
  const fake = fakeSession({ answer: answerWith({ references: [], prepare: [totalItem], incoming: notArray }) });
  const result = await askServer(fake.session, { files, path: declaration, positions: [nameAt] });
  assert.deepEqual(result, { references: [], calls: [] });
});

test("one call site per fromRanges entry, with from.uri as its uri", async () => {
  const incoming = [
    {
      from: { uri: callerUri, name: "checkout", kind: 12 },
      fromRanges: [
        { start: { line: 4, character: 2 }, end: { line: 4, character: 7 } },
        { start: { line: 9, character: 6 }, end: { line: 9, character: 11 } },
      ],
    },
  ];
  const fake = fakeSession({ answer: answerWith({ references: [], prepare: [totalItem], incoming }) });
  const result = await askServer(fake.session, { files, path: declaration, positions: [nameAt] });
  assert.deepEqual(result, {
    references: [],
    calls: [
      { uri: callerUri, line: 4, character: 2 },
      { uri: callerUri, line: 9, character: 6 },
    ],
  });
});

test("skips an incomingCalls element whose from.uri is not a string", async () => {
  const incoming = [
    { from: { uri: 3 }, fromRanges: [{ start: { line: 1, character: 1 } }] },
    { from: { uri: callerUri }, fromRanges: [{ start: { line: 4, character: 2 } }] },
  ];
  const fake = fakeSession({ answer: answerWith({ references: [], prepare: [totalItem], incoming }) });
  const result = await askServer(fake.session, { files, path: declaration, positions: [nameAt] });
  assert.deepEqual(result, { references: [], calls: [{ uri: callerUri, line: 4, character: 2 }] });
});

test("skips an incomingCalls element whose fromRanges is not an array", async () => {
  const incoming = [
    { from: { uri: callerUri }, fromRanges: { start: { line: 1, character: 1 } } },
    { from: { uri: callerUri }, fromRanges: [{ start: { line: 4, character: 2 } }] },
  ];
  const fake = fakeSession({ answer: answerWith({ references: [], prepare: [totalItem], incoming }) });
  const result = await askServer(fake.session, { files, path: declaration, positions: [nameAt] });
  assert.deepEqual(result, { references: [], calls: [{ uri: callerUri, line: 4, character: 2 }] });
});

test("skips an incomingCalls range whose start line is negative", async () => {
  const incoming = [
    {
      from: { uri: callerUri },
      fromRanges: [{ start: { line: -1, character: 2 } }, { start: { line: 4, character: 2 } }],
    },
  ];
  const fake = fakeSession({ answer: answerWith({ references: [], prepare: [totalItem], incoming }) });
  const result = await askServer(fake.session, { files, path: declaration, positions: [nameAt] });
  assert.deepEqual(result, { references: [], calls: [{ uri: callerUri, line: 4, character: 2 }] });
});

test("skips an incomingCalls range whose start character is not an integer", async () => {
  const incoming = [
    {
      from: { uri: callerUri },
      fromRanges: [{ start: { line: 3, character: 2.5 } }, { start: { line: 4, character: 2 } }],
    },
  ];
  const fake = fakeSession({ answer: answerWith({ references: [], prepare: [totalItem], incoming }) });
  const result = await askServer(fake.session, { files, path: declaration, positions: [nameAt] });
  assert.deepEqual(result, { references: [], calls: [{ uri: callerUri, line: 4, character: 2 }] });
});

test("skips an incomingCalls range with no start", async () => {
  const incoming = [
    {
      from: { uri: callerUri },
      fromRanges: [{ end: { line: 3, character: 2 } }, { start: { line: 4, character: 2 } }],
    },
  ];
  const fake = fakeSession({ answer: answerWith({ references: [], prepare: [totalItem], incoming }) });
  const result = await askServer(fake.session, { files, path: declaration, positions: [nameAt] });
  assert.deepEqual(result, { references: [], calls: [{ uri: callerUri, line: 4, character: 2 }] });
});

test("keeps an incomingCalls range whose start line and start character are both zero", async () => {
  const incoming = [{ from: { uri: callerUri }, fromRanges: [{ start: { line: 0, character: 0 } }] }];
  const fake = fakeSession({ answer: answerWith({ references: [], prepare: [totalItem], incoming }) });
  const result = await askServer(fake.session, { files, path: declaration, positions: [nameAt] });
  assert.deepEqual(result, { references: [], calls: [{ uri: callerUri, line: 0, character: 0 }] });
});

test("keeps references sites of every position in request order, neither sorted nor deduplicated", async () => {
  function referencesAnswer(params: unknown) {
    return positionOf(params).line === nameAt.line
      ? [refElement(declarationUri, { line: 30, character: 0 }), refElement(declarationUri, { line: 5, character: 4 })]
      : [refElement(declarationUri, { line: 5, character: 4 })];
  }
  const fake = fakeSession({ answer: answerWith({ references: referencesAnswer, prepare: [] }) });
  const result = await askServer(fake.session, { files, path: declaration, positions: [nameAt, otherAt] });
  assert.deepEqual({ result, calls: fake.calls }, {
    result: {
      references: [
        { uri: declarationUri, line: 30, character: 0 },
        { uri: declarationUri, line: 5, character: 4 },
        { uri: declarationUri, line: 5, character: 4 },
      ],
      calls: [],
    },
    calls: [
      storeOpen,
      cartOpen,
      refRequest(nameAt),
      prepareRequest(nameAt),
      refRequest(otherAt),
      prepareRequest(otherAt),
    ],
  });
});

test("keeps call sites of every position in request order, neither sorted nor deduplicated", async () => {
  function prepareAnswer(params: unknown) {
    return positionOf(params).line === nameAt.line ? [totalItem] : [sumItem];
  }
  function incomingAnswer(params: unknown) {
    const fromRanges =
      itemNameOf(params) === "total"
        ? [{ start: { line: 8, character: 1 } }, { start: { line: 3, character: 1 } }]
        : [{ start: { line: 3, character: 1 } }];
    return [{ from: { uri: callerUri }, fromRanges }];
  }
  const fake = fakeSession({ answer: answerWith({ references: [], prepare: prepareAnswer, incoming: incomingAnswer }) });
  const result = await askServer(fake.session, { files, path: declaration, positions: [nameAt, otherAt] });
  assert.deepEqual({ result, calls: fake.calls }, {
    result: {
      references: [],
      calls: [
        { uri: callerUri, line: 8, character: 1 },
        { uri: callerUri, line: 3, character: 1 },
        { uri: callerUri, line: 3, character: 1 },
      ],
    },
    calls: [
      storeOpen,
      cartOpen,
      refRequest(nameAt),
      prepareRequest(nameAt),
      incomingRequest(totalItem),
      refRequest(otherAt),
      prepareRequest(otherAt),
      incomingRequest(sumItem),
    ],
  });
});

test("languageId is typescript for a path ending in .TSX, since the .tsx check keeps letter case", async () => {
  const upper = "/repo/src/Cart.TSX";
  const upperUri = pathToFileURL(upper).href;
  const fake = fakeSession({ answer: answerWith({}) });
  await askServer(fake.session, { files: [{ path: upper, text: cartText }], path: upper, positions: [] });
  assert.deepEqual(fake.calls, [didOpen(upperUri, { languageId: "typescript", text: cartText })]);
});
