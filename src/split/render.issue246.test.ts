import { test } from "node:test";
import assert from "node:assert/strict";
import { type Chunk, type Unit } from "./pack.ts";
import { chunkScope } from "./render.ts";

interface ChunkOptions {
  id: number;
  units: Unit[];
}

function unit(file: string): Unit {
  return { file, rows: [{ text: "+const x = 1;", line: 1 }], tokens: 10, entities: ["f"] };
}

function chunk(options: ChunkOptions): Chunk {
  return { id: options.id, units: options.units, tokens: 10 };
}

test("chunkScope: a file whose name holds * or ? gets no key, since the key would be a glob", () => {
  const only = chunk({ id: 1, units: [unit("src/a**b.ts"), unit("src/c.ts")] });
  assert.deepEqual(Object.keys(chunkScope(only, { chunks: [only] })), ["src/c.ts"]);
  const starred = chunk({ id: 2, units: [unit("src/a*.ts"), unit("src/d?.ts")] });
  assert.deepEqual(chunkScope(starred, { chunks: [starred] }), {});
});
