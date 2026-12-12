// Packs call-site units into chunks in the order given, and says what each chunk may change.
import type { Chunk, Unit } from "../split/pack.ts";

interface PackCallersOptions {
  budget: number;
}

/**
 * Packs units into chunks in order, keeping units whole. A unit joins the last chunk while the total stays within
 * `budget`; a unit over the budget gets a chunk of its own. Chunks are numbered from 1 and carry no tier.
 */
export function packCallers(units: Unit[], options: PackCallersOptions): Chunk[] {
  const chunks: Chunk[] = [];
  for (const one of units) {
    const last = chunks.at(-1);
    if (last && last.tokens + one.tokens <= options.budget) {
      last.units.push(one);
      last.tokens += one.tokens;
    } else {
      chunks.push({ id: chunks.length + 1, tokens: one.tokens, units: [one] });
    }
  }
  return chunks;
}

/**
 * The `.scopes` edit list for one chunk: each file its units name, with the entity names it may change. A name is
 * the text before its first `::`; `<top-level>` is left out, so a file may map to an empty list. Only `edit` is
 * written, never `any` or `add`, so no new entity is allowed.
 */
export function callerScope(chunk: Chunk): Record<string, { edit: string[] }> {
  const scope: Record<string, { edit: string[] }> = {};
  for (const one of chunk.units) {
    if (!Object.hasOwn(scope, one.file)) scope[one.file] = { edit: [] };
    const edit = scope[one.file].edit;
    for (const entity of one.entities) {
      const name = checkName(entity);
      if (name !== "<top-level>" && !edit.includes(name)) edit.push(name);
    }
  }
  return scope;
}

function checkName(entity: string): string {
  const cut = entity.indexOf("::");
  return cut === -1 ? entity : entity.slice(0, cut);
}
