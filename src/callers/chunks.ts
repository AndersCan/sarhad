// Packs call-site units into chunks in the order given, and says what each chunk may change.
import { TOP_LEVEL } from "../scopes.ts";
import type { Chunk, Unit } from "../split/pack.ts";

interface PackCallersOptions {
  budget: number;
}

/** Units packed together, with their places in the order given. */
interface UnitGroup {
  tokens: number;
  placed: { unit: Unit; index: number }[];
}

/** One group per unit, but one for all of a file's `<top-level>` units: a scope names them as one, so two chunks would collide there. */
function unitGroups(units: Unit[]): UnitGroup[] {
  const groups: UnitGroup[] = [];
  const topLevels = new Map<string, UnitGroup>();
  for (const [index, unit] of units.entries()) {
    const isTopLevel = unit.entities.includes(TOP_LEVEL);
    const shared = isTopLevel ? topLevels.get(unit.file) : undefined;
    if (shared) {
      shared.placed.push({ unit, index });
      shared.tokens += unit.tokens;
      continue;
    }
    const group: UnitGroup = { tokens: unit.tokens, placed: [{ unit, index }] };
    groups.push(group);
    if (isTopLevel) topLevels.set(unit.file, group);
  }
  return groups;
}

/**
 * Packs units into chunks in order, keeping units whole and a file's `<top-level>` units together, where its first one
 * is. A group joins the last chunk while the total stays within `budget`; one over the budget gets a chunk of its own.
 * Chunks are numbered from 1 and carry no tier; the units in a chunk keep the order given.
 */
export function packCallers(units: Unit[], options: PackCallersOptions): Chunk[] {
  const packed: UnitGroup[] = [];
  for (const group of unitGroups(units)) {
    const last = packed.at(-1);
    if (last && last.tokens + group.tokens <= options.budget) {
      last.placed.push(...group.placed);
      last.tokens += group.tokens;
    } else {
      packed.push(group);
    }
  }
  const chunks: Chunk[] = [];
  for (const { tokens, placed } of packed) {
    placed.sort((left, right) => left.index - right.index);
    chunks.push({ id: chunks.length + 1, tokens, units: placed.map(({ unit }) => unit) });
  }
  return chunks;
}

/**
 * The `.scopes` edit list for one chunk: each file its units name, with the entity names it may change. A name is
 * the text before its first `::`; `<top-level>` stands for the file's top-level statements. Only `edit` is written,
 * never `any` or `add`, so no new entity is allowed.
 */
export function callerScope(chunk: Chunk): Record<string, { edit: string[] }> {
  const scope: Record<string, { edit: string[] }> = {};
  for (const one of chunk.units) {
    if (!Object.hasOwn(scope, one.file)) scope[one.file] = { edit: [] };
    const edit = scope[one.file].edit;
    for (const entity of one.entities) {
      const name = checkName(entity);
      if (!edit.includes(name)) edit.push(name);
    }
  }
  return scope;
}

function checkName(entity: string): string {
  const cut = entity.indexOf("::");
  return cut === -1 ? entity : entity.slice(0, cut);
}
