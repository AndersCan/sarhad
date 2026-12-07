// Copies each language's grammar into grammars/, so an installed sarhad needs no grammar packages.
import { copyFileSync, mkdirSync, rmSync } from "node:fs";
import { basename } from "node:path";
import { fileURLToPath } from "node:url";

async function main(): Promise<void> {
  const target = fileURLToPath(new URL("../grammars/", import.meta.url));
  rmSync(target, { recursive: true, force: true }); // with no copies left, LANGS resolves from node_modules
  const { LANGS } = await import("../src/lang.ts");
  mkdirSync(target);
  for (const spec of LANGS) copyFileSync(spec.wasm, target + basename(spec.wasm));
}

await main();
