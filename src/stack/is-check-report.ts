export interface CheckReport {
  base: string;
  changes: { file: string; creep: boolean }[];
}

export function isCheckReport(value: unknown): value is CheckReport {
  if (typeof value !== "object" || value === null) return false;
  if (!("base" in value) || typeof value.base !== "string") return false;
  if (!("changes" in value) || !Array.isArray(value.changes)) return false;
  return value.changes.every(
    (change: unknown) =>
      typeof change === "object" &&
      change !== null &&
      "file" in change &&
      typeof change.file === "string" &&
      "creep" in change &&
      typeof change.creep === "boolean",
  );
}
