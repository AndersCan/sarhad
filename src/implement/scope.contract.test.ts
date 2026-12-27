import { test } from "node:test";
import assert from "node:assert/strict";
import type { Chunk, Unit } from "../split/pack.ts";
import { chunkScope } from "./scope.ts";

/** Hand-built fixtures for chunkScope; nothing is mocked. Open values are listed in the report. */

interface UnitOptions {
  entities: string[];
  line?: number;
  extra?: Partial<Unit>;
}

interface ChunkOptions {
  units: Unit[];
}

function unit(file: string, options: UnitOptions): Unit {
  const rows = options.line === undefined ? [{ text: "-removed" }] : [{ text: "+added", line: options.line }];
  return { file, rows, tokens: 10, entities: options.entities, ...options.extra };
}

function chunk(id: number, options: ChunkOptions): Chunk {
  return { id, tokens: 10 * options.units.length, units: options.units };
}

test("chunkScope: a file only this chunk holds is any", () => {
  const a = chunk(1, { units: [unit("src/a.ts", { entities: ["f"], line: 1 })] });
  const b = chunk(2, { units: [unit("src/b.ts", { entities: ["g"], line: 1 })] });
  assert.deepEqual(chunkScope(a, { chunks: [a, b] }), { "src/a.ts": "any" });
});

test("chunkScope: a file no unit names an entity in gets any for its first chunk only", () => {
  const first = chunk(1, { units: [unit("NOTES.md", { entities: [], line: 1 })] });
  const second = chunk(2, { units: [unit("NOTES.md", { entities: [], line: 2 })] });
  const chunks = [first, second];
  assert.deepEqual(chunkScope(first, { chunks }), { "NOTES.md": "any" });
  assert.deepEqual(chunkScope(second, { chunks }), {});
});

test("chunkScope: the first chunk is the one with the lowest first line, not the earlier chunk", () => {
  const earlier = chunk(1, { units: [unit("NOTES.md", { entities: [], line: 9 })] });
  const later = chunk(2, { units: [unit("NOTES.md", { entities: [], line: 2 })] });
  const chunks = [earlier, later];
  assert.deepEqual(chunkScope(later, { chunks }), { "NOTES.md": "any" });
  assert.deepEqual(chunkScope(earlier, { chunks }), {});
});

test("chunkScope: a unit showing no file line counts as line 0, so it comes before line 5", () => {
  const withLine = chunk(1, { units: [unit("NOTES.md", { entities: [], line: 5 })] });
  const noLine = chunk(2, { units: [unit("NOTES.md", { entities: [] })] });
  const chunks = [withLine, noLine];
  assert.deepEqual(chunkScope(noLine, { chunks }), { "NOTES.md": "any" });
  assert.deepEqual(chunkScope(withLine, { chunks }), {});
});

test("chunkScope: units with the same first line keep chunk order", () => {
  const first = chunk(1, { units: [unit("NOTES.md", { entities: [], line: 3 })] });
  const second = chunk(2, { units: [unit("NOTES.md", { entities: [], line: 3 })] });
  const chunks = [first, second];
  assert.deepEqual(chunkScope(first, { chunks }), { "NOTES.md": "any" });
  assert.deepEqual(chunkScope(second, { chunks }), {});
});

test("chunkScope: the first chunk of a file gets edit of its owned entities and add true", () => {
  const first = chunk(1, { units: [unit("src/a.ts", { entities: ["one"], line: 1 })] });
  const second = chunk(2, { units: [unit("src/a.ts", { entities: ["two"], line: 2 })] });
  const chunks = [first, second];
  assert.deepEqual(chunkScope(first, { chunks }), { "src/a.ts": { edit: ["one"], add: true } });
  assert.deepEqual(chunkScope(second, { chunks }), { "src/a.ts": { edit: ["two"], add: ["two*"] } });
});

test("chunkScope: the first chunk gets edit empty with add true when it owns no entity", () => {
  const first = chunk(1, { units: [unit("src/a.ts", { entities: [], line: 1 })] });
  const second = chunk(2, { units: [unit("src/a.ts", { entities: ["two"], line: 2 })] });
  const chunks = [first, second];
  assert.deepEqual(chunkScope(first, { chunks }), { "src/a.ts": { edit: [], add: true } });
  assert.deepEqual(chunkScope(second, { chunks }), { "src/a.ts": { edit: ["two"], add: ["two*"] } });
});

test("chunkScope: a later chunk owning no entity of a file gets nothing for that file", () => {
  const first = chunk(1, { units: [unit("src/a.ts", { entities: ["one"], line: 1 })] });
  const second = chunk(2, { units: [unit("src/a.ts", { entities: [], line: 2 })] });
  assert.deepEqual(chunkScope(second, { chunks: [first, second] }), {});
});

test("chunkScope: an entity belongs to the chunk of the unit with the lowest first line", () => {
  const late = chunk(1, { units: [unit("src/a.ts", { entities: ["x"], line: 9 })] });
  const early = chunk(2, { units: [unit("src/a.ts", { entities: ["x"], line: 1 })] });
  const chunks = [late, early];
  assert.deepEqual(chunkScope(early, { chunks }), { "src/a.ts": { edit: ["x"], add: true } });
  assert.deepEqual(chunkScope(late, { chunks }), {});
});

test("chunkScope: a unit's first line is the lowest line it shows, not its first row", () => {
  const spread = chunk(1, {
    units: [unit("src/a.ts", { entities: ["p"], extra: { rows: [{ text: "+b", line: 50 }, { text: "+a", line: 1 }] } })],
  });
  const middle = chunk(2, { units: [unit("src/a.ts", { entities: ["q"], line: 10 })] });
  const chunks = [spread, middle];
  assert.deepEqual(chunkScope(spread, { chunks }), { "src/a.ts": { edit: ["p"], add: true } });
  assert.deepEqual(chunkScope(middle, { chunks }), { "src/a.ts": { edit: ["q"], add: ["q*"] } });
});

test("chunkScope: owner order is the order a walk over the file's units meets the entities", () => {
  const first = chunk(1, { units: [unit("src/a.ts", { entities: ["b", "a"], line: 1 })] });
  const second = chunk(2, { units: [unit("src/a.ts", { entities: ["c", "a"], line: 5 })] });
  const chunks = [first, second];
  assert.deepEqual(chunkScope(first, { chunks }), { "src/a.ts": { edit: ["b", "a"], add: true } });
  assert.deepEqual(chunkScope(second, { chunks }), { "src/a.ts": { edit: ["c"], add: ["c*"] } });
});

test("chunkScope: a chunk's edit and add lists follow owner order across its units sorted by first line", () => {
  const first = chunk(1, { units: [unit("src/a.ts", { entities: [], line: 1 })] });
  const second = chunk(2, {
    units: [unit("src/a.ts", { entities: ["m"], line: 7 }), unit("src/a.ts", { entities: ["k"], line: 3 })],
  });
  assert.deepEqual(chunkScope(second, { chunks: [first, second] }), {
    "src/a.ts": { edit: ["k", "m"], add: ["k*", "m*"] },
  });
});

test("chunkScope: an entity named by several units of one chunk appears once in edit and add", () => {
  const first = chunk(1, { units: [unit("src/a.ts", { entities: [], line: 1 })] });
  const second = chunk(2, {
    units: [unit("src/a.ts", { entities: ["x", "y"], line: 2 }), unit("src/a.ts", { entities: ["y"], line: 3 })],
  });
  assert.deepEqual(chunkScope(second, { chunks: [first, second] }), {
    "src/a.ts": { edit: ["x", "y"], add: ["x*", "y*"] },
  });
});

test("chunkScope: a pattern is the entity name with its trailing #digits removed, then *", () => {
  const first = chunk(1, { units: [unit("src/a.ts", { entities: [], line: 1 })] });
  const second = chunk(2, { units: [unit("src/a.ts", { entities: ["f#2"], line: 2 })] });
  assert.deepEqual(chunkScope(second, { chunks: [first, second] }), {
    "src/a.ts": { edit: ["f#2"], add: ["f*"] },
  });
});

test("chunkScope: #digits that are not trailing stay in the pattern", () => {
  const first = chunk(1, { units: [unit("src/a.ts", { entities: [], line: 1 })] });
  const second = chunk(2, { units: [unit("src/a.ts", { entities: ["f#2x"], line: 2 })] });
  assert.deepEqual(chunkScope(second, { chunks: [first, second] }), {
    "src/a.ts": { edit: ["f#2x"], add: ["f#2x*"] },
  });
});

test("chunkScope: an entity whose name is only #digits gives no pattern", () => {
  const first = chunk(1, { units: [unit("src/a.ts", { entities: [], line: 1 })] });
  const second = chunk(2, { units: [unit("src/a.ts", { entities: ["#2"], line: 2 })] });
  const scope = chunkScope(second, { chunks: [first, second] });
  assert.deepEqual(scope, { "src/a.ts": { edit: ["#2"] } });
  assert.deepEqual(Object.keys(scope["src/a.ts"]), ["edit"]);
});

test("chunkScope: an entity whose stem holds whitespace gives no pattern, also after #digits is removed", () => {
  const first = chunk(1, { units: [unit("src/a.ts", { entities: [], line: 1 })] });
  const second = chunk(2, { units: [unit("src/a.ts", { entities: ["a b", "a #2", "c"], line: 2 })] });
  assert.deepEqual(chunkScope(second, { chunks: [first, second] }), {
    "src/a.ts": { edit: ["a b", "a #2", "c"], add: ["c*"] },
  });
});

test("chunkScope: an entity whose stem holds * gives no pattern", () => {
  const first = chunk(1, { units: [unit("src/a.ts", { entities: [], line: 1 })] });
  const second = chunk(2, { units: [unit("src/a.ts", { entities: ["a*", "c"], line: 2 })] });
  assert.deepEqual(chunkScope(second, { chunks: [first, second] }), {
    "src/a.ts": { edit: ["a*", "c"], add: ["c*"] },
  });
});

test("chunkScope: an entity whose stem holds ? gives no pattern", () => {
  const first = chunk(1, { units: [unit("src/a.ts", { entities: [], line: 1 })] });
  const second = chunk(2, { units: [unit("src/a.ts", { entities: ["a?", "c"], line: 2 })] });
  assert.deepEqual(chunkScope(second, { chunks: [first, second] }), {
    "src/a.ts": { edit: ["a?", "c"], add: ["c*"] },
  });
});

test("chunkScope: within one file a pattern goes to the first owner chunk only", () => {
  const first = chunk(1, { units: [unit("src/a.ts", { entities: [], line: 1 })] });
  const second = chunk(2, { units: [unit("src/a.ts", { entities: ["foo"], line: 2 })] });
  const third = chunk(3, { units: [unit("src/a.ts", { entities: ["foo#2"], line: 3 })] });
  const chunks = [first, second, third];
  assert.deepEqual(chunkScope(second, { chunks }), { "src/a.ts": { edit: ["foo"], add: ["foo*"] } });
  const thirdScope = chunkScope(third, { chunks });
  assert.deepEqual(thirdScope, { "src/a.ts": { edit: ["foo#2"] } });
  assert.deepEqual(Object.keys(thirdScope["src/a.ts"]), ["edit"]);
});

test("chunkScope: a first chunk with add true gives its entities' patterns to no other chunk", () => {
  const first = chunk(1, { units: [unit("src/a.ts", { entities: ["foo"], line: 1 })] });
  const second = chunk(2, { units: [unit("src/a.ts", { entities: ["foo#2"], line: 2 })] });
  assert.deepEqual(chunkScope(second, { chunks: [first, second] }), {
    "src/a.ts": { edit: ["foo#2"], add: ["foo*"] },
  });
});

test("chunkScope: a chunk lists each of its patterns once", () => {
  const first = chunk(1, { units: [unit("src/a.ts", { entities: [], line: 1 })] });
  const second = chunk(2, { units: [unit("src/a.ts", { entities: ["foo", "foo#2"], line: 2 })] });
  assert.deepEqual(chunkScope(second, { chunks: [first, second] }), {
    "src/a.ts": { edit: ["foo", "foo#2"], add: ["foo*"] },
  });
});

test("chunkScope: with match a file's first chunk owning entities gets edit and add patterns, not add true", () => {
  const first = chunk(1, { units: [unit("src/a.ts", { entities: ["one"], line: 1 })] });
  const second = chunk(2, { units: [unit("src/a.ts", { entities: ["two"], line: 2 })] });
  const chunks = [first, second];
  assert.deepEqual(chunkScope(first, { chunks, match: true }), {
    "src/a.ts": { edit: ["one"], add: ["one*", "One*"] },
    "src/a.test.ts": "any",
  });
  assert.deepEqual(chunkScope(second, { chunks, match: true }), {
    "src/a.ts": { edit: ["two"], add: ["two*", "Two*"] },
    "src/a.two.test.ts": "any",
  });
});

test("chunkScope: with match a chunk owning no entity of a file gets nothing for it", () => {
  const first = chunk(1, { units: [unit("src/a.ts", { entities: ["one"], line: 1 })] });
  const second = chunk(2, { units: [unit("src/a.ts", { entities: [], line: 2 })] });
  assert.deepEqual(chunkScope(second, { chunks: [first, second], match: true }), {});
});

test("chunkScope: with match a file held by one chunk owning entities gets edit and add, not any", () => {
  const a = chunk(1, { units: [unit("src/a.ts", { entities: ["one"], line: 1 })] });
  const b = chunk(2, { units: [unit("src/b.ts", { entities: ["g"], line: 1 })] });
  assert.deepEqual(chunkScope(a, { chunks: [a, b], match: true }), {
    "src/a.ts": { edit: ["one"], add: ["one*", "One*"] },
    "src/a.test.ts": "any",
  });
});

test("chunkScope: with match a file held by one chunk owning no entity gets nothing", () => {
  const a = chunk(1, { units: [unit("src/a.ts", { entities: [], line: 1 })] });
  const b = chunk(2, { units: [unit("src/b.ts", { entities: ["g"], line: 1 })] });
  assert.deepEqual(chunkScope(a, { chunks: [a, b], match: true }), {});
});

test("chunkScope: with match an owned entity with no pattern leaves the add key out", () => {
  const a = chunk(1, { units: [unit("src/a.ts", { entities: ["#2"], line: 1 })] });
  const b = chunk(2, { units: [unit("src/b.ts", { entities: ["g"], line: 1 })] });
  const scope = chunkScope(a, { chunks: [a, b], match: true });
  assert.deepEqual(scope, { "src/a.ts": { edit: ["#2"] }, "src/a.test.ts": "any" });
  assert.deepEqual(Object.keys(scope["src/a.ts"]), ["edit"]);
});

test("chunkScope: a file whose name holds * gets nothing where any would be", () => {
  const only = chunk(1, {
    units: [unit("src/*.ts", { entities: [], line: 1 }), unit("src/b.ts", { entities: ["g"], line: 1 })],
  });
  assert.deepEqual(chunkScope(only, { chunks: [only] }), { "src/b.ts": "any" });
});

test("chunkScope: a file whose name holds ? gets nothing where any would be", () => {
  const only = chunk(1, {
    units: [unit("src/a?.ts", { entities: [], line: 1 }), unit("src/b.ts", { entities: ["g"], line: 1 })],
  });
  assert.deepEqual(chunkScope(only, { chunks: [only] }), { "src/b.ts": "any" });
});

test("chunkScope: a file whose name holds * and is spread over chunks gets nothing for either chunk when no entity is named", () => {
  const first = chunk(1, { units: [unit("x*.md", { entities: [], line: 1 })] });
  const second = chunk(2, { units: [unit("x*.md", { entities: [], line: 2 })] });
  const chunks = [first, second];
  assert.deepEqual(chunkScope(first, { chunks }), {});
  assert.deepEqual(chunkScope(second, { chunks }), {});
});

test("chunkScope: a file whose name holds * still gives its first chunk edit with add true when it owns an entity", () => {
  const first = chunk(1, { units: [unit("x*.md", { entities: ["f"], line: 1 })] });
  const second = chunk(2, { units: [unit("x*.md", { entities: ["g"], line: 2 })] });
  assert.deepEqual(chunkScope(first, { chunks: [first, second] }), {
    "x*.md": { edit: ["f"], add: true },
  });
});

test("chunkScope: a renamed unit adds its old path as any after the chunk's other keys", () => {
  const first = chunk(1, {
    units: [
      unit("src/new.ts", { entities: ["f"], line: 2, extra: { renamedFrom: "src/old.ts" } }),
      unit("src/b.ts", { entities: ["g"], line: 1 }),
    ],
  });
  const second = chunk(2, { units: [unit("src/new.ts", { entities: ["h"], line: 3 })] });
  const scope = chunkScope(first, { chunks: [first, second] });
  assert.deepEqual(scope, {
    "src/new.ts": { edit: ["f"], add: true },
    "src/b.ts": "any",
    "src/old.ts": "any",
  });
  assert.deepEqual(Object.keys(scope), ["src/new.ts", "src/b.ts", "src/old.ts"]);
});

test("chunkScope: a renamed unit in a chunk that is not the file's first chunk adds no old path", () => {
  const first = chunk(1, { units: [unit("src/new.ts", { entities: ["f"], line: 1 })] });
  const second = chunk(2, {
    units: [unit("src/new.ts", { entities: ["h"], line: 2, extra: { renamedFrom: "src/old.ts" } })],
  });
  assert.deepEqual(chunkScope(second, { chunks: [first, second] }), {
    "src/new.ts": { edit: ["h"], add: ["h*"] },
  });
});

test("chunkScope: a renamedFrom holding * adds no old path", () => {
  const first = chunk(1, {
    units: [unit("src/new.ts", { entities: ["f"], line: 1, extra: { renamedFrom: "src/old*.ts" } })],
  });
  const second = chunk(2, { units: [unit("src/new.ts", { entities: ["h"], line: 2 })] });
  assert.deepEqual(chunkScope(first, { chunks: [first, second] }), {
    "src/new.ts": { edit: ["f"], add: true },
  });
});

test("chunkScope: a renamedFrom holding ? adds no old path", () => {
  const first = chunk(1, {
    units: [unit("src/new.ts", { entities: ["f"], line: 1, extra: { renamedFrom: "src/old?.ts" } })],
  });
  const second = chunk(2, { units: [unit("src/new.ts", { entities: ["h"], line: 2 })] });
  assert.deepEqual(chunkScope(first, { chunks: [first, second] }), {
    "src/new.ts": { edit: ["f"], add: true },
  });
});

test("chunkScope: with match a renamed unit adds its old path as any", () => {
  const first = chunk(1, {
    units: [unit("src/new.ts", { entities: ["f"], line: 1, extra: { renamedFrom: "src/old.ts" } })],
  });
  const second = chunk(2, { units: [unit("src/new.ts", { entities: ["h"], line: 2 })] });
  const scope = chunkScope(first, { chunks: [first, second], match: true });
  assert.deepEqual(scope, {
    "src/new.ts": { edit: ["f"], add: ["f*", "F*"] },
    "src/new.test.ts": "any",
    "src/old.ts": "any",
  });
  assert.deepEqual(Object.keys(scope), ["src/new.ts", "src/new.test.ts", "src/old.ts"]);
});

test("chunkScope: a file this chunk does not hold has no key", () => {
  const a = chunk(1, { units: [unit("src/a.ts", { entities: ["f"], line: 1 })] });
  const b = chunk(2, { units: [unit("src/b.ts", { entities: ["g"], line: 1 })] });
  assert.deepEqual(chunkScope(b, { chunks: [a, b] }), { "src/b.ts": "any" });
});

test("chunkScope: a chunk with no units gets an empty scope", () => {
  const a = chunk(1, { units: [unit("src/a.ts", { entities: ["f"], line: 1 })] });
  const empty = chunk(2, { units: [] });
  assert.deepEqual(chunkScope(empty, { chunks: [a, empty] }), {});
});

test("chunkScope: keys follow the order the chunk's own units first name their files, not line order", () => {
  const first = chunk(1, {
    units: [unit("src/b.ts", { entities: [], line: 9 }), unit("src/a.ts", { entities: ["f"], line: 1 })],
  });
  const second = chunk(2, { units: [unit("src/a.ts", { entities: ["g"], line: 2 })] });
  const scope = chunkScope(first, { chunks: [first, second] });
  assert.deepEqual(scope, { "src/b.ts": "any", "src/a.ts": { edit: ["f"], add: true } });
  assert.deepEqual(Object.keys(scope), ["src/b.ts", "src/a.ts"]);
});
