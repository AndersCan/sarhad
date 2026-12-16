// Shows where an API declaration changed, for the text report.

/** Longest differing part shown per side; a longer one is cut and marked with `…`. */
export const API_SIDE_WIDTH = 60;

/** Options for `apiDelta`. */
interface ApiDeltaOptions {
  after?: string;
}

/** Arguments for `pairStart`. */
interface PairStartOptions {
  index: number;
}

/** Moves a cut index back one code unit when it would split a UTF-16 surrogate pair. */
function pairStart(text: string, options: PairStartOptions): number {
  const index = options.index;
  if (index <= 0) return index;
  const high = text.charCodeAt(index - 1);
  const low = text.charCodeAt(index);
  return high >= 0xd800 && high <= 0xdbff && low >= 0xdc00 && low <= 0xdfff ? index - 1 : index;
}

/** True when a cut at the index would split a UTF-16 surrogate pair. */
function splitsPair(text: string, options: PairStartOptions): boolean {
  return pairStart(text, options) !== options.index;
}

/**
 * Shows where two declarations differ, not their common prefix or suffix. Each side is capped at
 * API_SIDE_WIDTH characters, because a long declaration changed in two places would otherwise print whole.
 * Short inputs give the same text as the uncapped form. No cut ever splits a surrogate pair.
 */
export function apiDelta(before: string | undefined, options: ApiDeltaOptions): string {
  const old = before ?? "";
  const after = options.after ?? "";
  let prefix = 0;
  while (prefix < old.length && old[prefix] === after[prefix]) prefix++;
  prefix = Math.min(pairStart(old, { index: prefix }), pairStart(after, { index: prefix }));
  let suffix = 0;
  while (suffix < old.length - prefix && suffix < after.length - prefix && old.at(-1 - suffix) === after.at(-1 - suffix)) suffix++;
  while (suffix > 0 && (splitsPair(old, { index: old.length - suffix }) || splitsPair(after, { index: after.length - suffix }))) {
    suffix--;
  }
  function side(text: string) {
    const start = prefix > 24 ? pairStart(text, { index: prefix - 20 }) : 0;
    const end = text.length - suffix;
    const limit = pairStart(text, { index: Math.min(end, prefix + API_SIDE_WIDTH) });
    const widthCut = limit < end;
    const lead = start > 0 ? "…" : "";
    const trail = suffix || widthCut ? "…" : "";
    return lead + text.slice(start, limit) + trail;
  }
  const beforeText = side(old) || "∅";
  const afterText = side(after) || "∅";
  return `${beforeText} → ${afterText}`;
}
