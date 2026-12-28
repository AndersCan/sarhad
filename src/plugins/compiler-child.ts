/**
 * Runs in its own process, because the TypeScript compiler API blocks and can crash. typescript.ts spawns this file with
 * its jobs on stdin and reads one JSON result per job from stdout.
 */
import { readFileSync } from "node:fs";
import { relative } from "node:path";
import type { SourceFile } from "typescript/unstable/ast";
import { API, type Checker, type Project, type Snapshot, SymbolFlags } from "typescript/unstable/sync";

/** One entry to read: its source file and the tsconfig.json whose program holds it, both absolute. */
export interface EntryJob {
  id: string;
  file: string;
  config: string;
}

export interface ChildInput {
  top: string; // the plugin folder: file names in the result are relative to it
  entries: EntryJob[];
}

export interface NamedExport {
  name: string;
  file?: string; // the declaration file, aliases followed
  path?: string; // the declared name in that file
}

export type ChildResult = { id: string; names: NamedExport[] } | { id: string; reason: string };

function byName(a: NamedExport, b: NamedExport): number {
  if (a.name === b.name) return 0;
  return a.name < b.name ? -1 : 1;
}

interface ExportsOfOptions {
  checker: Checker;
  source: SourceFile;
  top: string;
}

function exportsOf(options: ExportsOfOptions): NamedExport[] {
  const { checker, source, top } = options;
  const module = checker.getSymbolAtLocation(source);
  if (module === undefined) return [];
  const names: NamedExport[] = [];
  for (const exported of checker.getExportsOfModule(module)) {
    const target = exported.flags & SymbolFlags.Alias ? checker.getAliasedSymbol(exported) : exported;
    const declaration = target.declarations[0]?.resolve();
    const file = declaration === undefined ? undefined : relative(top, declaration.getSourceFile().fileName);
    names.push({ name: exported.name, file, path: file === undefined ? undefined : target.name });
  }
  return names.sort(byName);
}

interface ResultsOfOptions {
  project: Project;
  jobs: EntryJob[];
  top: string;
}

function resultsOf(options: ResultsOfOptions): ChildResult[] {
  const { project, jobs, top } = options;
  const results: ChildResult[] = [];
  for (const job of jobs) {
    const source = project.program.getSourceFile(job.file);
    if (source === undefined) {
      results.push({ id: job.id, reason: "not in its tsconfig.json" });
      continue;
    }
    results.push({ id: job.id, names: exportsOf({ checker: project.checker, source, top }) });
  }
  return results;
}

function main(): void {
  const input: ChildInput = JSON.parse(readFileSync(0, "utf8"));
  const results: ChildResult[] = [];
  const api = new API();
  try {
    const configs = new Set(input.entries.map((job) => job.config));
    for (const config of configs) {
      const jobs = input.entries.filter((job) => job.config === config);
      let snapshot: Snapshot | undefined;
      try {
        snapshot = api.updateSnapshot({ openProjects: [config] });
        const project = snapshot.getProject(config);
        if (project === undefined) throw new Error(`no project for ${config}`);
        results.push(...resultsOf({ project, jobs, top: input.top }));
      } catch {
        for (const job of jobs) results.push({ id: job.id, reason: "compiler API failed" });
      } finally {
        snapshot?.dispose();
      }
    }
  } finally {
    api.close();
  }
  process.stdout.write(JSON.stringify(results));
}

main();
