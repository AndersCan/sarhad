// .scopes/<agent>.yaml:  <glob>: any | append | { edit: [names], add: bool }
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import type { Change } from "./diff.ts";

type Rule = { edit: string[]; add: boolean; any: boolean; append: boolean };
export type Scope = { agent: string; glob: string; re: RegExp; rule: Rule };

/**
 * `**\/` is zero or more directories (so src/**\/util.ts matches src/util.ts, not src/my-util.ts); `**` is anything,
 * and a trailing `**\/` (src/**\/) is anything too, as it was before.
 */
function globRe(glob: string): RegExp {
  const body = glob.replace(/\*\*\/$/, "**").replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*\*\/|\*\*|\*|\?/g, (m) => m === "**/" ? "(?:.*/)?" : m === "**" ? ".*" : m === "*" ? "[^/]*" : "[^/]");
  return new RegExp("^" + body + "$");
}

/** File name → text of each `.scopes/*.yaml|*.yml`, sorted by name. Empty when there is no `.scopes/`. */
export function readScopeFiles(repo: string): Record<string, string> {
  const dir = join(repo, ".scopes");
  const files: Record<string, string> = {};
  if (!existsSync(dir)) return files;
  for (const fileName of readdirSync(dir).sort()) {
    if (/\.ya?ml$/.test(fileName)) files[fileName] = readFileSync(join(dir, fileName), "utf8");
  }
  return files;
}

export function parseScopes(files: Record<string, string>): Scope[] {
  const scopes: Scope[] = [];
  for (const [fileName, text] of Object.entries(files)) {
    const doc = (parse(text) ?? {}) as Record<string, unknown>;
    for (const [glob, value] of Object.entries(doc)) {
      const options = (value && typeof value === "object" ? value : {}) as { edit?: string[]; add?: boolean };
      scopes.push({ agent: fileName.replace(/\.ya?ml$/, ""), glob, re: globRe(glob),
        rule: { edit: options.edit ?? [], add: !!options.add, any: value === "any", append: value === "append" } });
    }
  }
  return scopes;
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
