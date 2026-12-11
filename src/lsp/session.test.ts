import type { Channel, Session } from "./session.ts";
import { encodeFrame, openSession, takeFrames } from "./session.ts";
import assert from "node:assert/strict";
import { test } from "node:test";

interface FakeChannel {
  channel: Channel;
  written: string[];
  kills: { count: number };
  emitData(message: object): void;
  emitExit(): void;
}

/** A channel driven by hand: `emitData` plays the server's stdout, `written` holds what the client sent. */
function fakeChannel(): FakeChannel {
  const written: string[] = [];
  const kills = { count: 0 };
  const dataListeners: Array<(chunk: Buffer) => void> = [];
  const exitListeners: Array<() => void> = [];
  const channel: Channel = {
    write(text) {
      written.push(text);
    },
    onData(listener) {
      dataListeners.push(listener);
    },
    onExit(listener) {
      exitListeners.push(listener);
    },
    kill() {
      kills.count += 1;
    },
  };
  return {
    channel,
    written,
    kills,
    emitData(message) {
      for (const listener of dataListeners) listener(Buffer.from(encodeFrame(message)));
    },
    emitExit() {
      for (const listener of exitListeners) listener();
    },
  };
}

function framesWritten(fake: FakeChannel): unknown[] {
  return takeFrames(Buffer.from(fake.written.join(""))).messages;
}

interface OpenAnsweredOptions {
  timeoutMs: number;
}

/** Opens a session whose initialize is answered at once. */
async function openAnswered(fake: FakeChannel, options: OpenAnsweredOptions): Promise<Session> {
  const opened = openSession({ channel: fake.channel, rootUri: "file:///project", timeoutMs: options.timeoutMs });
  fake.emitData({ id: 1, result: {} });
  const session = await opened;
  if (session === undefined) throw new Error("initialize was answered, so the session opens");
  return session;
}

test("encodeFrame counts the body's UTF-8 bytes, not its characters", () => {
  // `{"text":"ä"}` is 12 characters but 13 bytes.
  assert.equal(encodeFrame({ text: "ä" }), 'Content-Length: 13\r\n\r\n{"text":"ä"}');
});

test("takeFrames reads two frames from one buffer", () => {
  const buffer = Buffer.from(encodeFrame({ id: 1 }) + encodeFrame({ id: 2 }));
  assert.deepStrictEqual(takeFrames(buffer), { messages: [{ id: 1 }, { id: 2 }], rest: Buffer.alloc(0) });
});

test("takeFrames keeps a frame split across two chunks until the rest arrives", () => {
  const frame = encodeFrame({ id: 3, method: "x" });
  const first = takeFrames(Buffer.from(frame.slice(0, 10)));
  assert.deepStrictEqual(first, { messages: [], rest: Buffer.from(frame.slice(0, 10)) });
  const second = takeFrames(Buffer.concat([first.rest, Buffer.from(frame.slice(10))]));
  assert.deepStrictEqual(second, { messages: [{ id: 3, method: "x" }], rest: Buffer.alloc(0) });
});

test("takeFrames keeps a header line with no blank line after it", () => {
  const buffer = Buffer.from("Content-Length: 5\r\n");
  assert.deepStrictEqual(takeFrames(buffer), { messages: [], rest: buffer });
});

test("takeFrames keeps a complete header whose body is still short", () => {
  const buffer = Buffer.from('Content-Length: 20\r\n\r\n{"id"');
  assert.deepStrictEqual(takeFrames(buffer), { messages: [], rest: buffer });
});

test("takeFrames skips junk bytes before a header", () => {
  const buffer = Buffer.from("junk\r\n" + encodeFrame({ id: 4 }));
  assert.deepStrictEqual(takeFrames(buffer), { messages: [{ id: 4 }], rest: Buffer.alloc(0) });
});

test("openSession answers a server request with null and ignores notifications", async () => {
  const fake = fakeChannel();
  const session = await openAnswered(fake, { timeoutMs: 1000 });
  fake.emitData({ jsonrpc: "2.0", method: "window/logMessage", params: {} });
  fake.emitData({ jsonrpc: "2.0", id: 7, method: "window/workDoneProgress/create", params: {} });
  session.notify("textDocument/didOpen", { params: {} });
  assert.deepStrictEqual(framesWritten(fake), [
    { jsonrpc: "2.0", id: 1, method: "initialize", params: { processId: process.pid, rootUri: "file:///project", capabilities: {} } },
    { jsonrpc: "2.0", method: "initialized", params: {} },
    { jsonrpc: "2.0", id: 7, result: null },
    { jsonrpc: "2.0", method: "textDocument/didOpen", params: {} },
  ]);
  await session.close();
});

test("a request with no answer resolves undefined at its deadline, and later requests resolve at once", async () => {
  const fake = fakeChannel();
  const session = await openAnswered(fake, { timeoutMs: 30 });
  assert.equal(await session.request("textDocument/hover", { params: {} }), undefined);
  const writesBefore = fake.written.length;
  assert.equal(await session.request("textDocument/definition", { params: {} }), undefined);
  assert.equal(fake.written.length, writesBefore);
});

test("a channel exit resolves a pending request undefined", async () => {
  const fake = fakeChannel();
  const session = await openAnswered(fake, { timeoutMs: 1000 });
  const pendingReply = session.request("textDocument/hover", { params: {} });
  fake.emitExit();
  assert.equal(await pendingReply, undefined);
});

test("an error reply resolves undefined", async () => {
  const fake = fakeChannel();
  const session = await openAnswered(fake, { timeoutMs: 1000 });
  const pendingReply = session.request("textDocument/hover", { params: {} });
  fake.emitData({ id: 2, error: { code: -32601, message: "no such method" } });
  assert.equal(await pendingReply, undefined);
  await session.close();
});

test("close sends shutdown, then exit once shutdown is answered, then kills the channel", async () => {
  const fake = fakeChannel();
  const session = await openAnswered(fake, { timeoutMs: 1000 });
  const closing = session.close();
  fake.emitData({ id: 2, result: null });
  await closing;
  assert.deepStrictEqual(framesWritten(fake).slice(-2), [
    { jsonrpc: "2.0", id: 2, method: "shutdown" },
    { jsonrpc: "2.0", method: "exit" },
  ]);
  assert.ok(fake.kills.count >= 1);
});

test("close kills the channel even when shutdown is never answered", async () => {
  const fake = fakeChannel();
  const session = await openAnswered(fake, { timeoutMs: 30 });
  await session.close();
  assert.ok(fake.kills.count >= 1);
});
