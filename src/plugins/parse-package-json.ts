// Reads a package.json's text. Anything that is not a JSON object gives undefined, so the caller passes the package over.
import type { PackageJson } from "./entries.ts";

function isPackageJson(value: unknown): value is PackageJson {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** The manifest's fields, or undefined when the text is missing, not JSON, or not an object. */
export function parsePackageJson(text: string | undefined): PackageJson | undefined {
  if (text === undefined) return undefined;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return undefined;
  }
  return isPackageJson(value) ? value : undefined;
}
