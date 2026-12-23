// The TypeScript project files a checkout of an older commit lacks.
import { copyFileSync, existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

interface CopyOptions {
  to: string;
}

interface CopyProjectFilesOptions extends CopyOptions {
  list?: (folder: string) => string[];
  exists?: (path: string) => boolean;
  copy?: (from: string, options: CopyOptions) => void;
}

function unsafeList(folder: string): string[] {
  return readdirSync(folder);
}

function unsafeExists(path: string): boolean {
  return existsSync(path);
}

function unsafeCopy(from: string, options: CopyOptions): void {
  copyFileSync(from, options.to);
}

/**
 * Copies the folder's `tsconfig*.json` files that `options.to` lacks, and returns their names. A commit from before the
 * project was added, or one that never tracked it, is then compiled as the working tree is, so its old errors are not new.
 */
export function copyProjectFiles(from: string, options: CopyProjectFilesOptions): string[] {
  const { to, list = unsafeList, exists = unsafeExists, copy = unsafeCopy } = options;
  const copied: string[] = [];
  for (const name of list(from)) {
    const target = join(to, name);
    if (!/^tsconfig.*\.json$/.test(name) || exists(target)) continue;
    copy(join(from, name), { to: target });
    copied.push(name);
  }
  return copied;
}
