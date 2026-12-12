import assert from "node:assert/strict";
import { test } from "node:test";
import { askServer } from "./callers.ts";
import { fakeSession } from "./fake-session.ts";

const declaration = "/repo/src/store.ts";
const declarationUri = "file:///repo/src/store.ts";
const position = { line: 2, character: 16 };

test("a references element with a negative start character is skipped and the rest kept", async () => {
  const fake = fakeSession({
    answer: (method) =>
      method === "textDocument/references"
        ? [
            { uri: declarationUri, range: { start: { line: 1, character: -1 } } },
            { uri: declarationUri, range: { start: { line: 4, character: 0 } } },
          ]
        : [],
  });
  const result = await askServer(fake.session, { files: [], path: declaration, positions: [position] });
  assert.deepEqual(result, { references: [{ uri: declarationUri, line: 4, character: 0 }], calls: [] });
});

test("an incoming call whose from has no uri contributes no site", async () => {
  const fake = fakeSession({
    answer: (method) =>
      method === "textDocument/prepareCallHierarchy"
        ? [{ name: "total" }]
        : method === "callHierarchy/incomingCalls"
          ? [{ from: {}, fromRanges: [{ start: { line: 1, character: 1 } }] }]
          : [],
  });
  const result = await askServer(fake.session, { files: [], path: declaration, positions: [position] });
  assert.deepEqual(result, { references: [], calls: [] });
});

test("a file whose path ends in .tsx is opened as typescriptreact with its text", async () => {
  const fake = fakeSession({ answer: () => undefined });
  await askServer(fake.session, { files: [{ path: "/repo/src/cart.tsx", text: "x" }], path: "/repo/src/cart.tsx", positions: [] });
  assert.deepEqual(fake.calls, [
    {
      kind: "notify",
      method: "textDocument/didOpen",
      params: { textDocument: { uri: "file:///repo/src/cart.tsx", languageId: "typescriptreact", version: 1, text: "x" } },
    },
  ]);
});

test("a references element that is not an object is skipped and the rest kept", async () => {
  const fake = fakeSession({
    answer: (method) =>
      method === "textDocument/references"
        ? ["not a site", { uri: declarationUri, range: { start: { line: 4, character: 0 } } }]
        : [],
  });
  const result = await askServer(fake.session, { files: [], path: declaration, positions: [position] });
  assert.deepEqual(result, { references: [{ uri: declarationUri, line: 4, character: 0 }], calls: [] });
});

test("an incoming call that is not an object is skipped and the rest kept", async () => {
  const fake = fakeSession({
    answer: (method) =>
      method === "textDocument/prepareCallHierarchy"
        ? [{ name: "total" }]
        : method === "callHierarchy/incomingCalls"
          ? ["not a call", { from: { uri: declarationUri }, fromRanges: [{ start: { line: 3, character: 2 } }] }]
          : [],
  });
  const result = await askServer(fake.session, { files: [], path: declaration, positions: [position] });
  assert.deepEqual(result, { references: [], calls: [{ uri: declarationUri, line: 3, character: 2 }] });
});

test("an incoming call with no from key is skipped and the rest kept", async () => {
  const fake = fakeSession({
    answer: (method) =>
      method === "textDocument/prepareCallHierarchy"
        ? [{ name: "total" }]
        : method === "callHierarchy/incomingCalls"
          ? [
              { fromRanges: [{ start: { line: 1, character: 1 } }] },
              { from: { uri: declarationUri }, fromRanges: [{ start: { line: 3, character: 2 } }] },
            ]
          : [],
  });
  const result = await askServer(fake.session, { files: [], path: declaration, positions: [position] });
  assert.deepEqual(result, { references: [], calls: [{ uri: declarationUri, line: 3, character: 2 }] });
});

test("an incoming call whose from is a string contributes no site", async () => {
  const fake = fakeSession({
    answer: (method) =>
      method === "textDocument/prepareCallHierarchy"
        ? [{ name: "total" }]
        : method === "callHierarchy/incomingCalls"
          ? [{ from: declarationUri, fromRanges: [{ start: { line: 1, character: 1 } }] }]
          : [],
  });
  const result = await askServer(fake.session, { files: [], path: declaration, positions: [position] });
  assert.deepEqual(result, { references: [], calls: [] });
});

test("an incoming call range that is not an object is skipped and the rest kept", async () => {
  const fake = fakeSession({
    answer: (method) =>
      method === "textDocument/prepareCallHierarchy"
        ? [{ name: "total" }]
        : method === "callHierarchy/incomingCalls"
          ? [{ from: { uri: declarationUri }, fromRanges: ["not a range", { start: { line: 1, character: 1 } }] }]
          : [],
  });
  const result = await askServer(fake.session, { files: [], path: declaration, positions: [position] });
  assert.deepEqual(result, { references: [], calls: [{ uri: declarationUri, line: 1, character: 1 }] });
});
