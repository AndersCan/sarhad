// A language server session played by a function, for tests of code that talks to one.
import type { NotifyOptions, RequestOptions, Session } from "./session.ts";

/** What the fake was sent, in order: a request, a notification, or `close`. */
export interface FakeCall {
  kind: "request" | "notify" | "close";
  method: string;
  params: unknown;
}

export interface FakeSessionOptions {
  /** The result of one request; `undefined` plays a server that did not answer. */
  answer: (method: string, params: unknown) => unknown;
}

export interface FakeSession {
  session: Session;
  calls: FakeCall[];
}

/** A session whose requests `answer` decides; every call is recorded, and after `close` requests resolve `undefined`. */
export function fakeSession(options: FakeSessionOptions): FakeSession {
  const calls: FakeCall[] = [];
  let closed = false;
  const session: Session = {
    request(method: string, call: RequestOptions): Promise<unknown> {
      calls.push({ kind: "request", method, params: call.params });
      return Promise.resolve(closed ? undefined : options.answer(method, call.params));
    },
    notify(method: string, call: NotifyOptions): void {
      calls.push({ kind: "notify", method, params: call.params });
    },
    close(): Promise<void> {
      calls.push({ kind: "close", method: "close", params: undefined });
      closed = true;
      return Promise.resolve();
    },
  };
  return { session, calls };
}
