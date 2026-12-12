import assert from "node:assert/strict";
import { fakeSession } from "./fake-session.ts";
import { test } from "node:test";

test("fakeSession answers each request with its function and records every call in order", async () => {
  const fake = fakeSession({ answer: (method, params) => ({ method, params }) });
  fake.session.notify("initialized", { params: {} });
  const result = await fake.session.request("textDocument/references", { params: { at: 1 } });
  assert.deepEqual({ result, calls: fake.calls }, {
    result: { method: "textDocument/references", params: { at: 1 } },
    calls: [
      { kind: "notify", method: "initialized", params: {} },
      { kind: "request", method: "textDocument/references", params: { at: 1 } },
    ],
  });
});

test("fakeSession resolves undefined after close, and records the close", async () => {
  const fake = fakeSession({ answer: () => [] });
  await fake.session.close();
  const result = await fake.session.request("textDocument/references", { params: {} });
  assert.deepEqual({ result, calls: fake.calls }, {
    result: undefined,
    calls: [
      { kind: "close", method: "close", params: undefined },
      { kind: "request", method: "textDocument/references", params: {} },
    ],
  });
});
