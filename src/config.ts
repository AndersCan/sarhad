// The one place that reads the environment: parsed once at startup.
import { dirname, join } from "node:path";
import { createRequire } from "node:module";

/**
 * A positive whole number of ms; anything else (unset, 0, empty, junk) gives the default.
 * Zero would disable the timeout, since spawnSync treats it as no limit.
 */
export function timeoutMs(raw: string | undefined): number {
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : 600_000;
}

export const config = {
  // The tsc binary: TypeScript 7 exports no ./bin path, so locate the package and use its bin entry.
  tscPath: process.env.SWARM_TSC ?? join(dirname(createRequire(import.meta.url).resolve("typescript/package.json")), "bin/tsc"),
  // A tsc run still going after this many ms is stopped and counts as a crash.
  tscTimeoutMs: timeoutMs(process.env.SWARM_TSC_TIMEOUT_MS),
  // no-color.org: a non-empty NO_COLOR turns colour off, even when FORCE_COLOR is also set.
  noColor: Boolean(process.env.NO_COLOR),
};
