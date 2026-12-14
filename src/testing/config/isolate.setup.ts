// Test-run preload: isolates config and cache folders for the whole test process tree.
import { isolateConfigDirs } from "./isolate.ts";

function main(): void {
  isolateConfigDirs(process.env);
}

main();
