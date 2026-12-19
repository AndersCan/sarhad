// Whether two scope globs can match a common path. Conservative: a true answer may be a false alarm, never a miss.

/** True when a glob segment holds a wildcard (`*` or `?`). */
function hasWildcard(segment: string): boolean {
  return /[*?]/.test(segment);
}

/** The literal text before the first wildcard, or the whole segment when it has none. */
function literalPrefix(segment: string): string {
  const at = segment.search(/[*?]/);
  return at === -1 ? segment : segment.slice(0, at);
}

/** The literal text after the last wildcard, or the whole segment when it has none. */
function literalSuffix(segment: string): string {
  const at = segment.search(/[*?][^*?]*$/);
  return at === -1 ? segment : segment.slice(at + 1);
}

/** Whether one path segment pattern matches the literal segment `text` (`*` and `?` never cross `/`, and a segment has none). */
function segmentMatches(pattern: string, text: string): boolean {
  const body = pattern.split("").map((ch) => {
    if (ch === "*") return "[^/]*";
    if (ch === "?") return "[^/]";
    return ch.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }).join("");
  return new RegExp(`^${body}$`, "s").test(text);
}

/** Whether two single-segment patterns can match a common name. */
function segmentsOverlap(a: string, b: string): boolean {
  if (a === b) return true;
  if (!hasWildcard(a) && !hasWildcard(b)) return false;
  if (!hasWildcard(a)) return segmentMatches(b, a);
  if (!hasWildcard(b)) return segmentMatches(a, b);
  // Both wildcard: any common name starts with one literal prefix and ends with one literal suffix, so each pair must be ordered.
  const prefixes = [literalPrefix(a), literalPrefix(b)];
  const suffixes = [literalSuffix(a), literalSuffix(b)];
  const prefixesOrdered = prefixes[0].startsWith(prefixes[1]) || prefixes[1].startsWith(prefixes[0]);
  const suffixesOrdered = suffixes[0].endsWith(suffixes[1]) || suffixes[1].endsWith(suffixes[0]);
  return prefixesOrdered && suffixesOrdered;
}

/** True when some path could match both glob `a` and glob `b`. Conservative: only the segments before a `**` are compared. */
export function globsOverlap(a: string, b: string): boolean {
  const aSegs = a.split("/");
  const bSegs = b.split("/");
  const aStar = aSegs.findIndex((seg) => seg.includes("**"));
  const bStar = bSegs.findIndex((seg) => seg.includes("**"));
  if (aStar === -1 && bStar === -1) {
    if (aSegs.length !== bSegs.length) return false;
    return aSegs.every((seg, i) => segmentsOverlap(seg, bSegs[i]));
  }
  const compared = Math.min(aStar === -1 ? Infinity : aStar, bStar === -1 ? Infinity : bStar);
  for (let i = 0; i < compared; i++) {
    if (i >= aSegs.length || i >= bSegs.length) return true;
    if (!segmentsOverlap(aSegs[i], bSegs[i])) return false;
  }
  return true;
}
