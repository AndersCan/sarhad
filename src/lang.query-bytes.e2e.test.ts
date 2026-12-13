import { queryRevision, unsafeReadQueryFiles } from "./lang.ts";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "node:test";

function revisionOf(bytes: Buffer): string {
  const dir = mkdtempSync(join(tmpdir(), "sarhad-query-"));
  try {
    writeFileSync(join(dir, "typescript.scm"), bytes);
    return queryRevision(() => unsafeReadQueryFiles(pathToFileURL(`${dir}/`)));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("queryRevision tells apart query files that differ only in invalid UTF-8 bytes", () => {
  const head = Buffer.from("; caf", "utf8");
  const tail = Buffer.from("\n", "utf8");
  const acute = revisionOf(Buffer.concat([head, Buffer.from([0xe9]), tail]));
  const grave = revisionOf(Buffer.concat([head, Buffer.from([0xe8]), tail]));
  assert.notEqual(acute, grave);
});
