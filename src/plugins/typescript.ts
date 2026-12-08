// TypeScript 7 (native). One tsc run per checkout gives both the errors and the .d.ts API:
// declaration emit type-checks the whole program.
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join, resolve, relative, dirname } from "node:path";
import { config } from "../config.ts";
import { extract } from "../entities.ts";
import type { Plugin, Diag, ApiEntry } from "./types.ts";

function walk(d: string, out: string[] = []) {
  if (existsSync(d)) for (const e of readdirSync(d, { withFileTypes: true })) {
    const p = join(d, e.name);
    if (e.isDirectory()) walk(p, out); else out.push(p);
  }
  return out;
}

interface DtsFile {
  file: string; // its path: the grammar is chosen by extension
  text: string;
}

/**
 * Public declarations of one emitted .d.ts. tree-sitter-typescript cannot parse an inline import type with type
 * arguments (`import("./x").T<A>`), and its error recovery cuts the declaration short; parse with each
 * `import("…")` swapped for an identifier, then put the import back in the text.
 */
export async function dtsApi(options: DtsFile): Promise<{ path: string; decl: string }[]> {
  const imports: string[] = [];
  function placeholder(found: string): string {
    const index = imports.push(found) - 1;
    return `__import${index}__`;
  }
  const parseable = options.text.replace(/import\("[^"\n]*"\)/g, placeholder);
  const api: { path: string; decl: string }[] = [];
  for (const entity of (await extract(options.file, parseable)) ?? []) {
    if (entity.parent || !entity.exported) continue;
    const decl = entity.text.replace(/__import(\d+)__/g, (_, index: string) => imports[Number(index)]);
    api.push({ path: entity.path, decl: decl.replace(/\bdeclare\s+/g, "").replace(/\s+/g, " ").trim() });
  }
  return api;
}

export const typescript: Plugin = {
  id: "tsc",
  applies: (dir) => existsSync(join(dir, "tsconfig.json")),
  async snapshot(dir, work) {
    const t0 = Date.now();
    const out = join(work, "dts");
    rmSync(out, { recursive: true, force: true });
    const run = spawnSync(config.tscPath, ["-p", dir, "--declaration", "--emitDeclarationOnly", "--declarationMap",
      "--noEmit", "false", "--noEmitOnError", "false", "--incremental", "false", "--composite", "false",
      "--outDir", out, "--pretty", "false"], { cwd: dir, encoding: "utf8", maxBuffer: 1 << 28, timeout: config.tscTimeoutMs });
    if (run.error) throw run.error;
    const stderr = run.stderr.trim();
    const diags: Diag[] = [];
    for (const l of run.stdout.split("\n")) {
      const m = l.match(/^(.+?)\((\d+),\d+\): error (TS\d+): (.*)$/);
      if (m) diags.push({ file: relative(dir, resolve(dir, m[1])), line: +m[2], code: m[3], msg: m[4] });
      else if (/^error TS\d+/.test(l)) diags.push({ file: "<config>", line: 0, code: l.split(":")[0].slice(6), msg: l });
    }
    // A run killed by a signal, or exiting non-zero with no diagnostics, crashed: that is not a result.
    const killed = run.signal !== null;
    const exitedWithoutDiagnostics = run.status !== 0 && diags.length === 0;
    if (killed || exitedWithoutDiagnostics) {
      throw new Error(`tsc crashed (status ${run.status}, signal ${run.signal}): ${stderr}`);
    }
    // The .d.ts.map names the source file, whatever rootDir/outDir layout the project uses.
    const api: ApiEntry[] = [];
    for (const f of walk(out).filter((f) => f.endsWith(".d.ts"))) {
      let src = f;
      try {
        const map = JSON.parse(readFileSync(f + ".map", "utf8"));
        src = resolve(dirname(f), map.sourceRoot ?? "", map.sources[0]);
      } catch { /* no map: keep the .d.ts path */ }
      const file = relative(dir, src);
      for (const entry of await dtsApi({ file: f, text: readFileSync(f, "utf8") })) api.push({ file, ...entry });
    }
    return { plugin: "tsc", api, diags, ms: Date.now() - t0 };
  },
};
