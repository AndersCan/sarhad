#!/usr/bin/env node
// sarhad start [repo]          record the base, snapshot its API and errors
// sarhad check [repo] [--json] report changes since base; exit 1 on CREEP or new errors
import { mkdirSync, writeFileSync, readFileSync, existsSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { git, snapshotCommit, stateDir, fileChanges } from "./git.ts";
import { diffChanges, type Change } from "./diff.ts";
import { loadScopes, claims, inAnyScope } from "./scopes.ts";
import { newDiags, type Plugin, type Snapshot, type ApiEntry, type Diag } from "./plugins/types.ts";
import { typescript } from "./plugins/typescript.ts";

const PLUGINS: Plugin[] = [typescript];
const [cmd = "check", ...rest] = process.argv.slice(2);
const repo = resolve(rest.find((a) => !a.startsWith("--")) ?? ".");
const asJson = rest.includes("--json");
const state = stateDir(repo);
const cacheFile = (base: string, p: Plugin) => join(state, "cache", base, `${p.id}.json`);

async function snapshotAll(dir: string, plugins: Plugin[]) {
  const work = mkdtempSync(join(tmpdir(), "sarhad-"));
  try {
    return await Promise.all(plugins.map((p) => { const w = join(work, p.id); mkdirSync(w); return p.snapshot(dir, w); }));
  } finally { rmSync(work, { recursive: true, force: true }); }
}

if (cmd === "start") {
  const base = snapshotCommit(repo);
  mkdirSync(join(state, "cache", base), { recursive: true });
  writeFileSync(join(state, "base"), base + "\n");
  // The working tree is the base right now, so check it in place: no worktree, warm caches.
  const plugins = PLUGINS.filter((p) => p.applies(repo));
  for (const s of await snapshotAll(repo, plugins)) {
    writeFileSync(cacheFile(base, PLUGINS.find((p) => p.id === s.plugin)!), JSON.stringify(s));
    console.log(`${s.plugin}: base has ${s.diags.length} errors, ${s.api.length} public declarations (${s.ms} ms)`);
  }
  console.log(`base ${base.slice(0, 12)} recorded; start the swarm`);
  process.exit(0);
}

if (cmd !== "check") { console.error("usage: sarhad start|check [repo] [--json]"); process.exit(2); }

const baseFile = join(state, "base");
if (!existsSync(baseFile)) { console.error("no base: run `sarhad start` before the swarm"); process.exit(2); }
const base = readFileSync(baseFile, "utf8").trim();

const changes = await diffChanges(fileChanges(repo, base));
const scopes = loadScopes(repo);

// Plugins: base from the cache written at start; a worktree only if it is missing.
const plugins = PLUGINS.filter((p) => p.applies(repo));
const cached = plugins.map((p) => existsSync(cacheFile(base, p)) ? JSON.parse(readFileSync(cacheFile(base, p), "utf8")) as Snapshot : null);
const missing = plugins.filter((_, i) => !cached[i]);
let baseSnaps: Snapshot[] = cached.filter((s): s is Snapshot => !!s);
const nowPromise = snapshotAll(repo, plugins);
if (missing.length) {
  const wt = mkdtempSync(join(tmpdir(), "swarm-base-"));
  try {
    git(repo, ["worktree", "add", "--detach", "-q", wt, base]);
    if (existsSync(join(repo, "node_modules"))) symlinkSync(join(repo, "node_modules"), join(wt, "node_modules"));
    baseSnaps = baseSnaps.concat(await snapshotAll(wt, missing));
  } finally { git(repo, ["worktree", "remove", "--force", wt]); rmSync(wt, { recursive: true, force: true }); }
}
const nowSnaps = await nowPromise;

type ApiChange = { plugin: string; file: string; path: string; before?: string; after?: string };
const apiChanges: ApiChange[] = [];
const errors: (Diag & { plugin: string })[] = [];
for (const now of nowSnaps) {
  const was = baseSnaps.find((s) => s.plugin === now.plugin)!;
  const idx = (a: ApiEntry[]) => new Map(a.map((e) => [`${e.file}|${e.path}`, e.decl]));
  const [b, a] = [idx(was.api), idx(now.api)];
  for (const k of new Set([...b.keys(), ...a.keys()])) {
    if (b.get(k) === a.get(k)) continue;
    const [file, path] = k.split("|");
    apiChanges.push({ plugin: now.plugin, file, path, before: b.get(k), after: a.get(k) });
  }
  errors.push(...newDiags(was.diags, now.diags).map((d) => ({ ...d, plugin: now.plugin })));
}

// ---- assemble ----
const structural = changes.filter((c) => c.type !== "cosmetic");
const rows = structural.map((c) => {
  const v = claims(c, scopes);
  const api = c.path.includes("::") ? undefined : apiChanges.find((a) => a.file === c.file && a.path === c.top);
  const sig = c.exported && c.type !== "added" && (c.headerChanged || !!api || c.type !== "modified");
  return { ...c, before: undefined, after: undefined, agents: v.agents, why: v.why,
    creep: v.agents.length === 0, overlap: v.agents.length > 1 && c.path !== "<top-level>", sig, api };
});
const shown = new Set(rows.filter((r) => r.api).map((r) => `${r.file}|${r.top}`));
// A rename or move removes the old declaration from the API; that is the same change, not a second one.
for (const r of rows) if (r.oldPath) shown.add(`${r.oldFile ?? r.file}|${r.oldPath.split("::")[0]}`);
// A member's CREEP is already its container's CREEP: report it once.
const creepTops = new Set(rows.filter((r) => r.creep && !r.path.includes("::")).map((r) => `${r.file}|${r.top}`));
for (const r of rows) if (r.creep && r.path.includes("::") && creepTops.has(`${r.file}|${r.top}`)) { r.creep = false; r.why = "see container"; }
const orphanApi = apiChanges.filter((a) => !shown.has(`${a.file}|${a.path}`)
  && !rows.some((r) => r.file === a.file && r.top === a.path && (r.type === "added" || r.type === "deleted")));
// Hints: files mentioning a changed signature that no scope covers. Textual, so a hint only;
// the compiler errors below are the evidence.
const warns: string[] = [];
for (const r of rows.filter((r) => r.sig)) {
  let hits: string[] = [];
  try { hits = git(repo, ["grep", "-l", "-w", "--untracked", "-F", r.top]).split("\n").filter(Boolean); } catch { /* none */ }
  const outside = hits.filter((f) => f !== r.file && !f.startsWith(".scopes/") && !inAnyScope(f, scopes));
  if (outside.length) warns.push(`${r.top} sig changed; mentioned outside every scope in ${outside.join(", ")}`);
}
for (const e of errors.filter((e) => !inAnyScope(e.file, scopes))) warns.push(`new ${e.plugin} error outside every scope: ${e.file}:${e.line} ${e.code}`);
const cosmetic = changes.filter((c) => c.type === "cosmetic").map((c) => `${c.file}::${c.path}`);
const creep = rows.filter((r) => r.creep).length;
const exit = creep || errors.length ? 1 : 0;

if (asJson) {
  console.log(JSON.stringify({ base, changes: rows, cosmetic, apiChanges, newErrors: errors, warnings: warns,
    timings: Object.fromEntries(nowSnaps.map((s) => [s.plugin, s.ms])), exit }, null, 2));
  process.exit(exit);
}
// Show where two declarations differ, not their common prefix.
function delta(a = "", b = "") {
  let i = 0; while (i < a.length && a[i] === b[i]) i++;
  let j = 0; while (j < a.length - i && j < b.length - i && a.at(-1 - j) === b.at(-1 - j)) j++;
  const cut = (s: string) => (i > 24 ? "…" + s.slice(i - 20, s.length - j) : s.slice(0, s.length - j)) + (j ? "…" : "");
  return `${cut(a) || "∅"} → ${cut(b) || "∅"}`;
}
for (const [file, rs] of Map.groupBy(rows, (r) => r.file)) {
  console.log(file);
  for (const r of rs) {
    const mark = { added: "+", deleted: "-", renamed: ">", moved: ">", modified: r.sig ? "!" : "~", cosmetic: "" }[r.type];
    const what = r.type === "added" ? `new${r.exported ? "" : ", unexported"}`
      : r.type === "renamed" || r.type === "moved" ? `${r.type} from ${r.type === "moved" ? r.oldFile + "::" : ""}${r.oldPath}`
      : r.type === "deleted" ? "deleted" : r.path === "<top-level>" ? "imports/statements" : r.sig ? "sig" : "body";
    const flag = r.creep ? `CREEP (${r.why})` : r.why === "see container" ? "(container CREEP)" : r.overlap ? `OVERLAP (${r.agents.join(", ")})` : "";
    console.log(`  ${mark} ${r.path.padEnd(18)} ${what.padEnd(18)} ${flag}`);
    if (r.api && r.type !== "added") console.log(`      api: ${delta(r.api.before, r.api.after)}`);
  }
}
for (const a of orphanApi) console.log(`API changed with no edit to it: ${a.file} ${a.path}: ${delta(a.before, a.after)}`);
if (cosmetic.length) console.log(`cosmetic only, ignored: ${cosmetic.join(", ")}`);
for (const s of nowSnaps) {
  const es = errors.filter((e) => e.plugin === s.plugin);
  console.log(`${s.plugin}: +${es.length} errors${es.length ? "  " + es.map((e) => `${e.file}:${e.line} ${e.code}`).join(", ") : ""}  (${s.ms} ms)`);
}
for (const w of warns) console.log(`WARN ${w}`);
process.exit(exit);
