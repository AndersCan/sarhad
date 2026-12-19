// Reads the package names and levels a .bumpy/*.md file asks for, for scripts/bump-check.ts.

export interface Bump {
  name: string;
  level: string;
}

/** One entry per frontmatter line; bumpy's reserved `$` keys are skipped. */
export function extractBumps(source: string): Bump[] {
  const lines = source.split(/\r?\n/);
  if (lines[0] !== "---") return [];
  const end = lines.indexOf("---", 1);
  if (end === -1) return [];
  const bumps: Bump[] = [];
  for (const line of lines.slice(1, end)) {
    const key = /^\s*(?:"([^"]+)"|'([^']+)'|([^\s:#"']+))\s*:\s*["']?([\w-]*)/.exec(line);
    if (key === null) continue;
    const name = key[1] ?? key[2] ?? key[3] ?? "";
    if (!name.startsWith("$")) bumps.push({ name, level: key[4] ?? "" });
  }
  return bumps;
}

/** Problems with one bump file: a name other than `pkg` (bumpy ignores it silently) or a major (sarhad is 0.x). */
export function bumpProblems(source: string, pkg: string): string[] {
  const problems: string[] = [];
  for (const bump of extractBumps(source)) {
    if (bump.name !== pkg) problems.push(`"${bump.name}" is not this package; the only package is "${pkg}"`);
    else if (bump.level === "major") problems.push(`"${bump.name}": major. Breaking changes are minor while sarhad is 0.x`);
  }
  return problems;
}
