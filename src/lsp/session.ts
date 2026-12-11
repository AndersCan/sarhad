/**
 * A minimal Language Server Protocol client over a byte channel: JSON-RPC frames, requests with a deadline,
 * and server-to-client requests answered with null. The channel is given, so nothing here spawns a process.
 */

/** The server's stdio, as the session sees it. */
export interface Channel {
  write(text: string): void;
  onData(listener: (chunk: Buffer) => void): void;
  onExit(listener: () => void): void;
  /** Ends the server for good: a server that ignores shutdown must still go. */
  kill(): void;
}

export interface RequestOptions {
  params: unknown;
}

export interface NotifyOptions {
  params: unknown;
}

export interface Session {
  /** The reply's `result`; undefined on an error reply, a missed deadline, or a server that has exited. */
  request(method: string, options: RequestOptions): Promise<unknown>;
  notify(method: string, options: NotifyOptions): void;
  /** Asks the server to shut down, waits at most `timeoutMs`, then kills the channel. */
  close(): Promise<void>;
}

export interface OpenSessionOptions {
  channel: Channel;
  /** The workspace root as a file:// URI. */
  rootUri: string;
  /** Each request's deadline, initialize included. */
  timeoutMs: number;
}

const HEADER_TAG = "Content-Length:";
const HEADER_END = Buffer.from("\r\n\r\n");

/** One `Content-Length` frame around a JSON message; the length counts UTF-8 bytes. */
export function encodeFrame(message: object): string {
  const body = JSON.stringify(message);
  return `${HEADER_TAG} ${Buffer.byteLength(body, "utf8")}\r\n\r\n${body}`;
}

export interface Frames {
  messages: unknown[];
  /** Bytes of a frame not yet complete. */
  rest: Buffer;
}

function contentLength(header: string): number | undefined {
  const match = /content-length:\s*(\d+)/i.exec(header);
  return match ? Number(match[1]) : undefined;
}

function parseJson(text: string): { value: unknown } | undefined {
  try {
    return { value: JSON.parse(text) };
  } catch {
    return undefined;
  }
}

/** The complete frames at the start of `buffer`. Bytes before a `Content-Length:` header are skipped. */
export function takeFrames(buffer: Buffer): Frames {
  const messages: unknown[] = [];
  let position = 0;
  for (;;) {
    const start = buffer.indexOf(HEADER_TAG, position);
    if (start < 0) {
      // A header tag may be split across chunks, so keep its possible first bytes.
      const keepFrom = Math.max(position, buffer.length - HEADER_TAG.length + 1);
      return { messages, rest: buffer.subarray(keepFrom) };
    }
    const headerEnd = buffer.indexOf(HEADER_END, start);
    if (headerEnd === -1) return { messages, rest: buffer.subarray(start) };
    const length = contentLength(buffer.toString("latin1", start, headerEnd));
    if (length === undefined) {
      position = start + HEADER_TAG.length;
      continue;
    }
    const bodyStart = headerEnd + HEADER_END.length;
    if (buffer.length < bodyStart + length) return { messages, rest: buffer.subarray(start) };
    const parsed = parseJson(buffer.toString("utf8", bodyStart, bodyStart + length));
    if (parsed !== undefined) messages.push(parsed.value);
    position = bodyStart + length;
  }
}

/** A message the server sent: a request (method and id), a reply (id), or a notification (method only). */
interface Incoming {
  id?: unknown;
  method?: unknown;
  result?: unknown;
  error?: unknown;
}

function isIncoming(value: unknown): value is Incoming {
  return value instanceof Object;
}

interface PendingRequest {
  resolve: (result: unknown) => void;
  timer: NodeJS.Timeout;
}

/** An initialized session, or undefined when the server does not answer `initialize` in time. */
export function openSession(options: OpenSessionOptions): Promise<Session | undefined> {
  const { channel, rootUri, timeoutMs } = options;
  const pending = new Map<number, PendingRequest>();
  let nextId = 1;
  let dead = false;
  let received: Buffer = Buffer.alloc(0);

  /** Ends the session: every waiting request resolves undefined, and the channel is killed. */
  function markDead(): void {
    dead = true;
    for (const entry of pending.values()) {
      clearTimeout(entry.timer);
      entry.resolve(undefined);
    }
    pending.clear();
    channel.kill();
  }

  function writeFrame(message: object): void {
    if (!dead) channel.write(encodeFrame(message));
  }

  function handle(message: Incoming): void {
    if (message.method !== undefined) {
      if (message.id !== undefined) writeFrame({ jsonrpc: "2.0", id: message.id, result: null });
      return;
    }
    if (typeof message.id !== "number") return;
    const entry = pending.get(message.id);
    if (entry === undefined) return;
    pending.delete(message.id);
    clearTimeout(entry.timer);
    entry.resolve(message.error === undefined ? message.result : undefined);
  }

  function request(method: string, call: RequestOptions): Promise<unknown> {
    if (dead) return Promise.resolve(undefined);
    const id = nextId;
    nextId += 1;
    return new Promise((resolve) => {
      const timer = setTimeout(markDead, timeoutMs);
      pending.set(id, { resolve, timer });
      writeFrame({ jsonrpc: "2.0", id, method, params: call.params });
    });
  }

  function notify(method: string, call: NotifyOptions): void {
    writeFrame({ jsonrpc: "2.0", method, params: call.params });
  }

  async function close(): Promise<void> {
    if (!dead) {
      await request("shutdown", { params: undefined });
      notify("exit", { params: undefined });
    }
    markDead();
  }

  const session: Session = { request, notify, close };

  channel.onData((chunk) => {
    received = Buffer.concat([received, chunk]);
    const frames = takeFrames(received);
    received = frames.rest;
    for (const message of frames.messages) {
      if (isIncoming(message)) handle(message);
    }
  });
  channel.onExit(markDead);

  const initialized = request("initialize", {
    params: { processId: process.pid, rootUri, capabilities: {} },
  });
  return initialized.then((result) => {
    if (result === undefined) {
      markDead();
      return undefined;
    }
    notify("initialized", { params: {} });
    return session;
  });
}
