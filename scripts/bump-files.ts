// Reads the package names and levels a .bumpy/*.md file asks for, for scripts/bump-check.ts.
// The frontmatter regex is the one bumpy's own parseBumpFile has.
import { parseDocument } from "yaml";

export interface Bump {
  name: string;
  level: string;
}

export interface BumpFile {
  bumps: Bump[];
  /** Why bumpy would not read the frontmatter; empty when every entry is readable. */
  errors: string[];
}

const levels = new Set(["major", "minor", "patch", "none"]);

/** Each package's level: a string value, or an object's `bump`. Keys starting with `$` are bumpy's reserved keys. */
export function readBumpFile(source: string): BumpFile {
  const match = /^---\n([\s\S]*?)\n?---\n?([\s\S]*)$/.exec(source);
  if (match === null) return { bumps: [], errors: ["no frontmatter (expected --- delimiters)"] };
  const frontmatter = match[1] ?? "";
  if (frontmatter.trim() === "") return { bumps: [], errors: [] };
  const doc = parseDocument(frontmatter);
  const yamlErrors = [...doc.errors, ...doc.warnings].map((problem) => `invalid YAML: ${problem.message}`);
  if (yamlErrors.length > 0) return { bumps: [], errors: yamlErrors };
  const map: unknown = doc.toJS();
  const isMapping = typeof map === "object" && map !== null && !Array.isArray(map);
  if (!isMapping) {
    return { bumps: [], errors: ["frontmatter is not a map of package names to levels"] };
  }
  const bumps: Bump[] = [];
  const errors: string[] = [];
  for (const [name, value] of Object.entries(map)) {
    if (name.startsWith("$")) continue;
    const level: unknown = typeof value === "object" && value !== null && "bump" in value ? value.bump : value;
    if (typeof level === "string" && levels.has(level)) bumps.push({ name, level });
    else errors.push(`"${name}" needs a bump level: major, minor, patch or none`);
  }
  return { bumps, errors };
}

export function extractBumps(source: string): Bump[] {
  return readBumpFile(source).bumps;
}

/** Problems with one bump file: unreadable frontmatter, a name other than `pkg` (bumpy ignores it silently) or a major (sarhad is 0.x). */
export function bumpProblems(source: string, pkg: string): string[] {
  const { bumps, errors } = readBumpFile(source);
  const problems = [...errors];
  for (const bump of bumps) {
    if (bump.name !== pkg) problems.push(`"${bump.name}" is not this package; the only package is "${pkg}"`);
    else if (bump.level === "major") problems.push(`"${bump.name}": major. Breaking changes are minor while sarhad is 0.x`);
  }
  return problems;
}
