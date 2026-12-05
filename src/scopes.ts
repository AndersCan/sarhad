// .scopes/<agent>.yaml:  <glob>: any | append | { edit: [names], add: bool }
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import type { Change } from "./diff.ts";

type Rule = { edit: string[]; add: boolean; any: boolean; append: boolean };
export type Scope = { agent: string; glob: string; re: RegExp; rule: Rule };

// `**/` is zero or more directories (so src/**/util.ts matches src/util.ts, not src/my-util.ts); `**` is anything.
function globRe(glob: string): RegExp {
  const DIRS = "", ANY = ""; // private-use placeholders, never in a glob
  return new RegExp("^" + glob
    .replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*\*\//g, DIRS).replace(/\*\*/g, ANY)
    .replace(/\*/g, "[^/]*").replace(/\?/g, "[^/]")
    .replace(new RegExp(DIRS, "g"), "(?:.*/)?").replace(new RegExp(ANY, "g"), ".*") + "$");
}

export function loadScopes(repo: string): Scope[] {
  const dir = join(repo, ".scopes");
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => /\.ya?ml$/.test(f)).flatMap((f) => {
    const doc = (parse(readFileSync(join(dir, f), "utf8")) ?? {}) as Record<string, unknown>;
    return Object.entries(doc).map(([glob, v]) => {
      const o = (v && typeof v === "object" ? v : {}) as { edit?: string[]; add?: boolean };
      return { agent: f.replace(/\.ya?ml$/, ""), glob, re: globRe(glob),
        rule: { edit: o.edit ?? [], add: !!o.add, any: v === "any", append: v === "append" } };
    });
  });
}

export type Verdict = { agents: string[]; why: string };

/** Which agents' scopes allow this change. Scopes name top-level entities; a member edit is an edit of its container. */
export function claims(c: Change, scopes: Scope[]): Verdict {
  const agents = new Set<string>();
  let why = "no scope claims it";
  const allows = (file: string, test: (r: Rule) => boolean, whyNot: (s: Scope) => string) => {
    const ok = new Set<string>();
    for (const s of scopes) {
      if (!s.re.test(file)) continue;
      if (s.rule.any || test(s.rule)) ok.add(s.agent);
      else why = whyNot(s);
    }
    return ok;
  };
  const notListed = (name: string) => (s: Scope) =>
    s.rule.append ? "scope is append-only" : `${name} not in ${s.agent}'s edit list`;
  if (c.path === "<top-level>") {
    // Imports and top-level statements: any agent scoped to the file may need them.
    for (const s of scopes) if (s.re.test(c.file)) agents.add(s.agent);
    return { agents: [...agents], why: "no scope covers this file" };
  }
  const newTop = c.type === "added" && !c.path.includes("::");
  const created = (r: Rule) => c.fileCreated && r.add;

  if (c.type === "moved") {
    // Leaving the old file is an edit there; arriving is an add here. Both must be allowed.
    const from = allows(c.oldFile!, (r) => r.edit.includes(c.oldPath!.split("::")[0]), notListed(c.oldPath!));
    const to = allows(c.file, (r) => r.add || r.append || created(r), () => `cannot add to ${c.file}`);
    for (const a of from) if (to.has(a)) agents.add(a);
    if (from.size && to.size && !agents.size) why = "move needs one agent allowed at both ends";
  } else {
    const names = c.type === "renamed" ? [c.oldPath!.split("::")[0], c.top] : [c.top];
    for (const a of allows(c.file,
      (r) => created(r) || (newTop && (r.add || r.append)) || (!newTop && names.every((n) => r.edit.includes(n)) ),
      notListed(c.top))) agents.add(a);
  }
  return { agents: [...agents], why };
}

export const inAnyScope = (file: string, scopes: Scope[]) => scopes.some((s) => s.re.test(file));
