// Lines added and removed between two texts, as a line diff counts them.

export interface LineDelta {
  added: number;
  removed: number;
}

export interface Texts {
  before?: string; // absent: the entity is new
  after?: string;  // absent: the entity is gone
}

// Past this many cells the middle is counted as replaced whole: an upper bound, never a hang.
const MAX_CELLS = 4_000_000;

function linesOf(text: string | undefined): string[] {
  if (text === undefined || text === "") return [];
  const lines = text.split("\n");
  if (lines.at(-1) === "") lines.pop(); // a final newline ends the last line, it does not start one
  return lines;
}

interface LinePair {
  old: string[];
  now: string[];
}

/** Longest common subsequence length of two line lists, in one row of memory. */
function commonLines(pair: LinePair): number {
  const { old, now } = pair;
  let previous = new Array<number>(now.length + 1).fill(0);
  for (const oldLine of old) {
    const current = new Array<number>(now.length + 1).fill(0);
    for (let j = 1; j <= now.length; j++) {
      current[j] = oldLine === now[j - 1] ? previous[j - 1] + 1 : Math.max(previous[j], current[j - 1]);
    }
    previous = current;
  }
  return previous[now.length];
}

export function lineDelta(texts: Texts): LineDelta {
  const old = linesOf(texts.before);
  const now = linesOf(texts.after);
  let start = 0;
  while (start < old.length && start < now.length && old[start] === now[start]) start++;
  let end = 0;
  while (end < old.length - start && end < now.length - start && old.at(-1 - end) === now.at(-1 - end)) end++;
  const oldMiddle = old.slice(start, old.length - end);
  const nowMiddle = now.slice(start, now.length - end);
  // A line with no equal line on the other side can never be kept, so it does not count toward the cap.
  const nowSet = new Set(nowMiddle);
  const oldSet = new Set(oldMiddle);
  const oldMatchable = oldMiddle.filter((line) => nowSet.has(line));
  const nowMatchable = nowMiddle.filter((line) => oldSet.has(line));
  const tooBig = oldMatchable.length * nowMatchable.length > MAX_CELLS;
  const kept = tooBig ? 0 : commonLines({ old: oldMatchable, now: nowMatchable });
  return { added: nowMiddle.length - kept, removed: oldMiddle.length - kept };
}

/** Each distinct line once, in first-seen order; a repeated one ends with its count, as in `… (×3)`. */
export function countRepeats(lines: string[]): string[] {
  const counts = new Map<string, number>();
  for (const line of lines) counts.set(line, (counts.get(line) ?? 0) + 1);
  return [...counts].map(([line, count]) => (count > 1 ? `${line} (×${count})` : line));
}
