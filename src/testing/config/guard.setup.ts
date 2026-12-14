/**
 * Loaded with --import before every test run: unit test files that write to disk or spawn a process fail at the call.
 */
import { guardUnitTestIO } from "./guard.ts";

function main(): void {
  guardUnitTestIO(process.argv[1]);
}

main();
