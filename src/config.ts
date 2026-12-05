// The one place that reads the environment: parsed once at startup.
import { dirname, join } from "node:path";
import { createRequire } from "node:module";

export const config = {
  // The tsc binary: TypeScript 7 exports no ./bin path, so locate the package and use its bin entry.
  tscPath: process.env.SWARM_TSC ?? join(dirname(createRequire(import.meta.url).resolve("typescript/package.json")), "bin/tsc"),
  // A tsc run still going after this many ms is stopped and counts as a crash.
  tscTimeoutMs: Number(process.env.SWARM_TSC_TIMEOUT_MS ?? 600_000),
};
