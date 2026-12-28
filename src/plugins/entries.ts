// The entry points of a package.json and the TypeScript source behind each. Pure: the file checks are injected.
import { posix } from "node:path";

/** The package.json fields that name entry points; any other field is ignored. */
export interface PackageJson {
  name?: unknown;
  exports?: unknown;
  types?: unknown;
  typings?: unknown;
  module?: unknown;
  main?: unknown;
}

export interface PackageEntry {
  id: string; // the package name plus the subpath: `hono/ssg`, or `hono` for `.`
  subpath: string; // `.` or `./ssg`
  pattern: boolean; // the subpath holds `*`: it names many files, so it is not compared
  targets: string[]; // JS or TS targets, relative to the package folder
}

const JS_OR_TS = /\.[cm]?[jt]sx?$/;
const TS_SOURCE = /\.(ts|tsx|mts|cts)$/;
const DECLARATION = /\.d\.[cm]?ts$/;
const TS_EXTENSIONS = [".ts", ".tsx", ".mts", ".cts"];

/** Every string under a value, nested ones too. */
function stringsUnder(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(stringsUnder);
  if (value !== null && typeof value === "object") return Object.values(value).flatMap(stringsUnder);
  return [];
}

/** The subpaths an `exports` value names: its `.`-keys, or `.` when it has none (a string, an array or conditions). */
function subpathsOf(exports: unknown): [string, unknown][] {
  const isMap = exports !== null && typeof exports === "object" && !Array.isArray(exports);
  if (isMap) {
    const keyed = Object.entries(exports).filter(([key]) => key.startsWith("."));
    if (keyed.length > 0) return keyed;
  }
  return [[".", exports]];
}

/**
 * One entry per subpath of a package: the `.`-keys of `exports`, `.` for an `exports` with no such key, or `.` from
 * `types`, `typings`, `module` and `main` when there is no `exports`. Entries with no JS or TS target are dropped.
 */
export function entriesOf(pkg: PackageJson): PackageEntry[] {
  const name = typeof pkg.name === "string" ? pkg.name : "";
  const legacy: [string, unknown][] = [[".", { types: pkg.types, typings: pkg.typings, module: pkg.module, main: pkg.main }]];
  const subpaths = pkg.exports !== undefined ? subpathsOf(pkg.exports) : legacy;
  const entries: PackageEntry[] = [];
  for (const [subpath, value] of subpaths) {
    const targets = stringsUnder(value).filter((target) => JS_OR_TS.test(target));
    if (targets.length === 0) continue;
    const id = subpath === "." ? name : name + subpath.slice(1);
    entries.push({ id, subpath, pattern: subpath.includes("*"), targets });
  }
  return entries;
}

function isTsSource(path: string): boolean {
  return TS_SOURCE.test(path) && !DECLARATION.test(path);
}

/** The path without its JS or TS extension: `dist/x.d.ts` and `dist/x.js` both give `dist/x`. */
function withoutExtension(path: string): string {
  return path.replace(/(\.d)?\.[cm]?[jt]sx?$/, "");
}

interface SourceOfOptions {
  isFile: (path: string) => boolean; // whether a path relative to the package folder is an existing file
}

/**
 * The TypeScript source of one target, relative to the package folder, or undefined. The target itself when it is an
 * existing non-declaration TS file; else its path without the extension with leading folders dropped one at a time,
 * trying `src/<rest>` then `<rest>` with each TS extension (`./dist/types/helper/ssg/index.d.ts` gives
 * `src/helper/ssg/index.ts`).
 */
export function sourceOf(target: string, options: SourceOfOptions): string | undefined {
  const { isFile } = options;
  const path = posix.normalize(target);
  // A target outside the package folder has no source inside it.
  const outside = path.startsWith("../") || path.startsWith("/") || path === "..";
  if (outside) return undefined;
  if (isTsSource(path) && isFile(path)) return path;
  const parts = withoutExtension(path).split("/");
  for (let drop = 0; drop < parts.length; drop++) {
    const rest = parts.slice(drop);
    const restPath = rest.join("/");
    for (const folder of ["src/", ""]) {
      for (const extension of TS_EXTENSIONS) {
        const candidate = folder + restPath + extension;
        if (isFile(candidate)) return candidate;
      }
    }
  }
  return undefined;
}
