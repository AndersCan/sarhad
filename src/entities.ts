// Language-neutral entity extraction on tree-sitter.
import { Parser, Language, Query, type Node } from "web-tree-sitter";
import { createHash } from "node:crypto";
import { LANGS, langFor, type LangSpec } from "./lang.ts";

export type Entity = {
  path: string;       // qualified name inside the file: "Options::strict"
  name: string;
  kind: string;
  parent: string | null;
  exported: boolean;
  text: string;       // definition including wrappers (export, decorators)
  startLine: number;  // 1-based
  endLine: number;
  tokens: string;     // hash of leaf tokens without comments: equal means cosmetic-only edit
  shape: string;      // hash of tokens with this entity's own name blanked: finds renames/moves
  header: string;     // text before the body, whitespace-collapsed: a syntactic signature
};

await Parser.init();
const loaded = new Map<string, { parser: Parser; query: Query }>();
async function load(spec: LangSpec) {
  let l = loaded.get(spec.id);
  if (!l) {
    const lang = await Language.load(spec.wasm);
    const parser = new Parser(); parser.setLanguage(lang);
    l = { parser, query: new Query(lang, spec.query) };
    loaded.set(spec.id, l);
  }
  return l;
}

const h = (s: string) => createHash("sha1").update(s).digest("hex").slice(0, 16);
function leaves(n: Node, out: Node[]) {
  if (n.type === "comment" || n.type.endsWith("_comment")) return out;
  if (n.childCount === 0) out.push(n);
  else for (const c of n.children) if (c) leaves(c, out);
  return out;
}

/** Entities of one file, or null when no grammar covers it (the caller treats the file as one unit). */
export async function extract(file: string, text: string): Promise<Entity[] | null> {
  const spec = langFor(file);
  if (!spec) return null;
  const { parser, query } = await load(spec);
  const tree = parser.parse(text)!;
  const defs: { def: Node; outer: Node; name: Node; kind: string }[] = [];
  for (const m of query.matches(tree.rootNode)) {
    const def = m.captures.find((c) => c.name.startsWith("def."));
    const name = m.captures.find((c) => c.name === "name");
    if (!def || !name) continue;
    let outer = def.node;
    // Climb wrappers that hold only this definition (`const a = 1, b = 2` keeps each declarator apart).
    while (outer.parent && spec.wrappers.has(outer.parent.type)
      && outer.parent.namedChildren.filter((c) => c?.type === outer.type).length === 1) outer = outer.parent;
    defs.push({ def: def.node, outer, name: name.node, kind: def.name.slice(4) });
  }
  defs.sort((a, b) => a.outer.startIndex - b.outer.startIndex || b.outer.endIndex - a.outer.endIndex);

  const out: Entity[] = [];
  const stack: { end: number; e: Entity }[] = [];
  const seen = new Map<string, number>();
  for (const d of defs) {
    while (stack.length && stack.at(-1)!.end <= d.outer.startIndex) stack.pop();
    const parent = stack.at(-1)?.e ?? null;
    const raw = d.name.text.replace(/^"|"$/g, "");
    const name = d.kind === "test" ? `test ${raw}` : raw; // Zig `test "add"` must not collide with `fn add`
    let path = parent ? `${parent.path}::${name}` : name;
    const n = (seen.get(path) ?? 0) + 1; seen.set(path, n);
    if (n > 1) path += `#${n}`; // overloads, duplicate tests
    const toks = leaves(d.outer, []);
    const body = d.def.childForFieldName("body");
    const e: Entity = {
      path, name, kind: d.kind, parent: parent?.path ?? null,
      exported: spec.exported(d.outer, name, parent ? parent.exported : null),
      text: d.outer.text,
      startLine: d.outer.startPosition.row + 1, endLine: d.outer.endPosition.row + 1,
      tokens: h(toks.map((t) => t.text).join("\u0001")),
      shape: h(toks.map((t) => (t.startIndex === d.name.startIndex ? "<name>" : t.text)).join("\u0001")),
      header: (body ? text.slice(d.outer.startIndex, body.startIndex) : d.outer.text).replace(/\s+/g, " ").trim(),
    };
    out.push(e);
    stack.push({ end: d.outer.endIndex, e });
  }
  // Code outside every definition (imports, top-level statements) is one pseudo-entity per file,
  // so a changed import or side effect is never invisible.
  const tops = out.filter((e) => !e.parent).map((e) => defs.find((d) => d.outer.startPosition.row + 1 === e.startLine)!.outer);
  const rest = leaves(tree.rootNode, []).filter((t) => !tops.some((o) => t.startIndex >= o.startIndex && t.endIndex <= o.endIndex));
  if (rest.length) {
    const toks = rest.map((t) => t.text).join("\u0001");
    const lines = [...new Set(rest.map((t) => t.startPosition.row))];
    out.push({ path: "<top-level>", name: "<top-level>", kind: "module", parent: null, exported: false,
      text: lines.map((r) => text.split("\n")[r]).join("\n"), startLine: lines[0] + 1, endLine: lines.at(-1)! + 1,
      tokens: h(toks), shape: h(toks), header: "" });
  }
  return out;
}

export const supported = LANGS.flatMap((l) => l.exts);
