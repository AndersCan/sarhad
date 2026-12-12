// The project's tsc as a language server for one repository.
import { openSession, type Session } from "./session.ts";
import { pathToFileURL } from "node:url";
import { tscChannel } from "../plugins/typescript.ts";

/** Each request's deadline: references across a large project take seconds, so one that takes a minute is stuck. */
const REQUEST_MS = 60_000;

export interface StartServerOptions {
  /** The tsc binary to run as `tsc --lsp --stdio`. */
  tscPath: string;
}

/** A session with `tsc --lsp --stdio` run in `top`, the root it is given; undefined when it does not start or answer `initialize`. */
export function startServer(top: string, options: StartServerOptions): Promise<Session | undefined> {
  const channel = tscChannel({ tscPath: options.tscPath, cwd: top });
  return openSession({ channel, rootUri: pathToFileURL(top).href, timeoutMs: REQUEST_MS });
}
