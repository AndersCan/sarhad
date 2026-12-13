import type { NotifyOptions, RequestOptions, Session } from "./session.ts";
import assert from "node:assert/strict";
import { namesOtherSymbol } from "./resolve.ts";
import { test } from "node:test";

const OTHER_TARGET = { uri: "file:///repo/src/other.ts", range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } } };

const session: Session = {
  request(_method: string, _call: RequestOptions): Promise<unknown> {
    return Promise.resolve(OTHER_TARGET);
  },
  notify(_method: string, _call: NotifyOptions): void {},
  close(): Promise<void> {
    return Promise.resolve();
  },
};

const OTHER_FILE = "/repo/src/c.ts";
const declaration = { file: "/repo/src/a.ts", startLine: 1, endLine: 1 };

/** The real path of a file that has no symlinks: the path itself. */
function samePath(path: string): string {
  return path;
}

test("namesOtherSymbol: a comment inside an identifier run keeps the name counted", async () => {
  const text = "export function h(x: number) {\n  return/*c*/g(x) + m[\"g\"](x);\n}\n";
  const result = await namesOtherSymbol({ session, file: OTHER_FILE, text, name: "g", declaration, realPath: samePath, opened: new Set<string>() });
  assert.equal(result, false);
});

test("namesOtherSymbol: a spaced comment before the identifier keeps the name counted", async () => {
  const text = "export function h(x: number) {\n  return /*c*/ g(x) + m[\"g\"](x);\n}\n";
  const result = await namesOtherSymbol({ session, file: OTHER_FILE, text, name: "g", declaration, realPath: samePath, opened: new Set<string>() });
  assert.equal(result, false);
});
