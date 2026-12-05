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
      for (const e of (await extract(f, readFileSync(f, "utf8"))) ?? []) {
        if (e.parent || !e.exported) continue;
        api.push({ file, path: e.path, decl: e.text.replace(/\bdeclare\s+/g, "").replace(/\s+/g, " ").trim() });
      }
    }
    return { plugin: "tsc", api, diags, ms: Date.now() - t0 };
  },
};
