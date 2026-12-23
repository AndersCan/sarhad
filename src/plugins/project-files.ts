// The TypeScript project files a checkout of an older commit lacks.
import { copyFileSync, existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

interface CopyProjectFilesOptions {
  to: string;
}

/**
 * Copies the folder's `tsconfig*.json` files that `options.to` lacks, and returns their names. A commit from before the
 * project was added, or one that never tracked it, is then compiled as the working tree is, so its old errors are not new.
 */
export function unsafeCopyProjectFiles(from: string, options: CopyProjectFilesOptions): string[] {
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    const target = join(options.to, name);
    if (!/^tsconfig.*\.json$/.test(name) || existsSync(target)) continue;
    copyFileSync(join(from, name), target);
    copied.push(name);
  }
  return copied;
}
