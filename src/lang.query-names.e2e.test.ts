import { unsafeReadQueryFiles } from "./lang.ts";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "node:test";

test("unsafeReadQueryFiles reads file names containing # and %XX literally", () => {
  const dir = mkdtempSync(join(tmpdir(), "sarhad-query-names-"));
  try {
    writeFileSync(join(dir, "a#b.scm"), "; hash", "utf8");
    writeFileSync(join(dir, "x%20y.scm"), "; percent", "utf8");
    const files = unsafeReadQueryFiles(pathToFileURL(`${dir}/`));
    const byName = new Map(files.map((file) => [file.name, file.text]));
    assert.equal(byName.get("a#b.scm"), "; hash");
    assert.equal(byName.get("x%20y.scm"), "; percent");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
