// A language plugin answers two questions about one checkout: what is its public API,
// and which compiler errors does it have. The core diffs base against now.
export type Diag = { file: string; line: number; code: string; msg: string };
/** One public declaration, keyed like entities: file plus top-level path. `decl` is normalized text. */
export type ApiEntry = { file: string; path: string; decl: string };
/** One export of an entry point: the name, and where it is declared (aliases followed). */
export interface EntryName { name: string; file?: string; path?: string }
/** The exports of one package entry point, `hono/ssg`. `file` is its TypeScript source. */
export interface EntryExports { id: string; file: string; names: EntryName[] }
export interface SkippedEntry { id: string; reason: string }
/** `entries` and `skippedEntries` are absent in a cache an older sarhad wrote. */
export type Snapshot = {
  plugin: string;
  api: ApiEntry[];
  diags: Diag[];
  ms: number;
  entries?: EntryExports[];
  skippedEntries?: SkippedEntry[];
};

export interface Plugin {
  id: string;
  applies(dir: string): boolean;
  /** `work` is a scratch directory the plugin may write to. */
  snapshot(dir: string, work: string): Promise<Snapshot>;
}

/** Errors in `now` that base did not have. Line numbers are ignored: edits shift them. */
export function newDiags(base: Diag[], now: Diag[]): Diag[] {
  const key = (d: Diag) => `${d.file}|${d.code}|${d.msg}`;
  const left = new Map<string, number>();
  for (const d of base) left.set(key(d), (left.get(key(d)) ?? 0) + 1);
  return now.filter((d) => {
    const n = left.get(key(d)) ?? 0;
    if (n > 0) { left.set(key(d), n - 1); return false; }
    return true;
  });
}
