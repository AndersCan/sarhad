import assert from "node:assert/strict";
import { config } from "../config.ts";
import { join } from "node:path";
import { startServer } from "./server.ts";
import { test } from "node:test";
import { tmpdir } from "node:os";

test("startServer gives a session that answers once the project's tsc has started", async () => {
  const session = await startServer(tmpdir(), { tscPath: config.tscPath });
  try {
    const answer = await session?.request("workspace/symbol", { params: { query: "" } });
    assert.deepEqual({ started: session !== undefined, answered: answer !== undefined }, { started: true, answered: true });
  } finally {
    await session?.close();
  }
});

test("startServer gives undefined when tsc cannot be run", async () => {
  assert.equal(await startServer(tmpdir(), { tscPath: join(tmpdir(), "sarhad-no-such-tsc") }), undefined);
});
