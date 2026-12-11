import type { NotifyOptions, RequestOptions, Session } from "./session.ts";
import assert from "node:assert/strict";
import { namesOtherSymbol } from "./resolve.ts";
import { test } from "node:test";

const session: Session = {
  request(_method: string, _call: RequestOptions): Promise<unknown> {
    return Promise.resolve(undefined);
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

test("namesOtherSymbol: a name mentioned only in a line comment is true", async () => {
  const text = "// g(1) is what callers used to write\nexport const z = 1;\n";
  const result = await namesOtherSymbol({ session, file: OTHER_FILE, text, name: "g", declaration, realPath: samePath, opened: new Set<string>() });
  assert.equal(result, true);
});

test("namesOtherSymbol: a name mentioned only in a block comment is true", async () => {
  const text = "/* g */\nexport const z = 1;\n";
  const result = await namesOtherSymbol({ session, file: OTHER_FILE, text, name: "g", declaration, realPath: samePath, opened: new Set<string>() });
  assert.equal(result, true);
});

test("namesOtherSymbol: a name used only as a string key is false", async () => {
  const text = "export const v = m[\"g\"]();\n";
  const result = await namesOtherSymbol({ session, file: OTHER_FILE, text, name: "g", declaration, realPath: samePath, opened: new Set<string>() });
  assert.equal(result, false);
});

test("namesOtherSymbol: a comment mention plus a string mention is false", async () => {
  const text = "// g(1) is what callers used to write\nexport const v = m[\"g\"]();\n";
  const result = await namesOtherSymbol({ session, file: OTHER_FILE, text, name: "g", declaration, realPath: samePath, opened: new Set<string>() });
  assert.equal(result, false);
});
