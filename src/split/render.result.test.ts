import { type Chunk, type Unit } from "./pack.ts";
import { renderText, type SplitResult } from "./render.ts";
import assert from "node:assert/strict";
import { test } from "node:test";

function unit(overrides: Partial<Unit> & { file: string }): Unit {
  return {
    rows: [{ text: "+const x = 1;", line: 1 }],
    tokens: 10,
    entities: ["f"],
    ...overrides,
  };
}

interface ChunkOptions {
  units: Unit[];
}

function chunk(id: number, options: ChunkOptions): Chunk {
  const { units } = options;
  return { id, tokens: units.reduce((total, u) => total + u.tokens, 0), units };
}

function resultOf(chunks: Chunk[], extra: Partial<SplitResult> = {}): SplitResult {
  return { mode: "review", maxTokens: 1000, notes: {}, chunks, warnings: [], ...extra };
}

function lastLine(text: string): string {
  const lines = text.trimEnd().split("\n");
  return lines[lines.length - 1];
}

test("sarhad#140: result line keeps 'at most N per chunk' when every chunk is within budget", () => {
  const result = resultOf([chunk(1, { units: [unit({ file: "src/a.ts", tokens: 100 })] }), chunk(2, { units: [unit({ file: "src/b.ts", tokens: 100 })] })], { maxTokens: 2000 });
  assert.match(lastLine(renderText(result)), /, at most 2000 per chunk$/);
});

test("sarhad#140: result line says budget and count over when one chunk is over N", () => {
  const result = resultOf([chunk(1, { units: [unit({ file: "src/a.ts", tokens: 150 })] }), chunk(2, { units: [unit({ file: "src/b.ts", tokens: 50 })] })], { maxTokens: 120 });
  const line = lastLine(renderText(result));
  assert.match(line, /, budget 120 per chunk, 1 over$/);
  assert.doesNotMatch(line, /at most/);
});

test("sarhad#140: result line counts every chunk over N", () => {
  const result = resultOf([
    chunk(1, { units: [unit({ file: "src/a.ts", tokens: 150 })] }),
    chunk(2, { units: [unit({ file: "src/b.ts", tokens: 130 })] }),
    chunk(3, { units: [unit({ file: "src/c.ts", tokens: 100 })] }),
  ], { maxTokens: 120 });
  assert.match(lastLine(renderText(result)), /, budget 120 per chunk, 2 over$/);
});
