import { test } from "node:test";
import assert from "node:assert/strict";
import { type Chunk, type Unit } from "./pack.ts";
import { chunkScope } from "../implement/scope.ts";

interface ChunkOptions {
  id: number;
  units: Unit[];
}

interface UnitOptions {
  entities?: string[];
  line?: number;
}

function unit(file: string, options: UnitOptions = {}): Unit {
  const { entities = ["f"], line = 1 } = options;
  return { file, rows: [{ text: "+const x = 1;", line }], tokens: 10, entities };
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

test("chunkScope: a starred file spread over chunks keeps each chunk's entity edit list", () => {
  const first = chunk({ id: 1, units: [unit("src/big*.ts", { entities: ["f0", "f1"] })] });
  const second = chunk({ id: 2, units: [unit("src/big*.ts", { entities: ["f2"], line: 50 })] });
  const chunks = [first, second];
  assert.deepEqual(chunkScope(first, { chunks }), { "src/big*.ts": { edit: ["f0", "f1"], add: true } });
  assert.deepEqual(chunkScope(second, { chunks }), { "src/big*.ts": { edit: ["f2"], add: ["f2*"] } });
});
