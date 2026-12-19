// Language-neutral entity extraction on tree-sitter.
import { Language, type Node, Parser, Query, type Tree } from "web-tree-sitter";
import { createHash } from "node:crypto";
import { LANGS, langFor, type LangSpec } from "./lang.ts";

type EntityPart = {
  text: string;
  tokens: string;
  /** Statements part only: one hash per top-level statement, in file order. */
  units?: string[];
};

export type Entity = {
  path: string;       // qualified name inside the file: "Options::strict"
  name: string;
  kind: string;
  parent: string | null;
  exported: boolean;
  text: string;       // definition including wrappers (export, decorators)
  startLine: number;  // 1-based
  endLine: number;
  /** For `<top-level>`, the 1-based lines its code sits on; its startLine..endLine range holds other entities too. */
  lines?: number[];
  /** For `<top-level>`, its import lines and its other statements, each with its own text and token hash. */
  parts?: { imports: EntityPart; statements: EntityPart };
  tokens: string;     // hash of leaf tokens without ordinary comments: equal means cosmetic-only edit
  suppressions: string[]; // suppression comments inside it (`// @ts-ignore`), trimmed
  shape: string;      // hash of tokens with this entity's own name blanked: finds renames/moves
  header: string;     // text before the body, whitespace-collapsed: a syntactic signature
  /** For a const whose value is a function, the text before that function's body, whitespace-collapsed like `header`. */
  initializerHeader?: string;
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

// Function node types a const initializer may hold; `function` is the older grammar name, `generator_function` is `function*`.
const FUNCTION_VALUE_TYPES = new Set(["arrow_function", "function_expression", "function", "generator_function"]);

const h = (s: string) => createHash("sha1").update(s).digest("hex").slice(0, 16);
function isComment(node: Node): boolean {
  return node.type === "comment" || node.type.endsWith("_comment");
}

interface LeafOptions {
  keep?: RegExp; // comments matching it are tokens: a suppression is code, not commentary
}

/** Leaf tokens under `root`; comments are dropped unless they match `options.keep`. */
function leaves(root: Node, options: LeafOptions): Node[] {
  const out: Node[] = [];
  function walk(node: Node): void {
    if (isComment(node)) {
      if (options.keep?.test(node.text)) out.push(node);
      return;
    }
    if (node.childCount === 0) out.push(node);
    for (const child of node.children) if (child) walk(child);
  }
  walk(root);
  return out;
}

/** Titles of the `describe("…", …)` calls around a test case, outermost first. */
function suiteTitles(node: Node): string[] {
  const titles: string[] = [];
  for (let a = node.parent; a; a = a.parent) {
    if (a.type !== "call_expression") continue;
    const callee = a.childForFieldName("function");
    const firstArg = a.childForFieldName("arguments")?.namedChildren[0];
    const isDescribe = callee?.type === "identifier" && callee.text === "describe";
    if (isDescribe && firstArg?.type === "string") {
      titles.unshift(firstArg.text.replace(/^["'`]|["'`]$/g, ""));
    }
  }
  return titles;
}

function suppressionsOf(tokens: Node[]): string[] {
  const found: string[] = [];
  for (const token of tokens) if (isComment(token)) found.push(token.text.trim());
  return found;
}

interface PartOfOptions {
  text: string; // the whole file's text
}

/** The text lines a top-level token list sits on (every row each token spans), and the hash of its token texts. */
function partOf(tokens: Node[], options: PartOfOptions): EntityPart {
  if (!tokens.length) return { text: "", tokens: "" };
  const codeRows = new Set<number>();
  for (const token of tokens) for (let row = token.startPosition.row; row <= token.endPosition.row; row++) codeRows.add(row);
  const textLines = options.text.split("\n");
  const rows = [...codeRows].sort((a, b) => a - b);
  const rowTexts: string[] = [];
  for (const row of rows) rowTexts.push(textLines[row]);
  const tokenTexts: string[] = [];
  for (const token of tokens) tokenTexts.push(token.text);
  return { text: rowTexts.join("\n"), tokens: h(tokenTexts.join("\u0001")) };
}

interface StatementUnitsOptions {
  roots: Node[]; // the root node's children, in document order
  tops: Node[]; // outer nodes of the top-level entities
  markerRows: Set<number>; // rows holding a conflict marker
}

// Git's exact marker forms: `<<<<<<< label`, bare `=======`, `>>>>>>> label`, `||||||| base`.
const CONFLICT_MARKER = /^(?:<{7}(?: .*)?|={7}|>{7}(?: .*)?|\|{7}(?: .*)?)$/m;

/** Same text with every conflict marker line blanked (spaces, newlines kept), so offsets and rows stay put. */
function maskConflictMarkers(text: string): string {
  return text.replace(new RegExp(CONFLICT_MARKER.source, "gm"), (line) => line.replace(/[^\n]/g, " "));
}

/** One hash per root child that holds statement tokens and no top-level entity or syntax error; any other root child gives none. */
function statementUnits(tokens: Node[], options: StatementUnitsOptions): string[] {
  const groups = new Map<number, string[]>();
  let root = 0;
  for (const token of tokens) {
    while (root < options.roots.length - 1 && options.roots[root].endIndex < token.endIndex) root++;
    const texts = groups.get(root) ?? [];
    texts.push(token.text);
    groups.set(root, texts);
  }
  const units: string[] = [];
  for (const [index, texts] of groups) {
    const node = options.roots[index];
    if (node.hasError) continue;
    const spansMarker = [...options.markerRows].some((row) => row >= node.startPosition.row && row <= node.endPosition.row);
    if (!spansMarker && options.tops.some((top) => top.startIndex >= node.startIndex && top.endIndex <= node.endIndex)) continue;
    units.push(h(texts.join("\u0001")));
  }
  return units;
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
    const raw = d.name.text.replace(/^["'`]|["'`]$/g, "");
    const name = d.kind === "test" ? `test ${raw}` : raw; // Zig `test "add"` must not collide with `fn add`
    // The same case name in two suites is two entities: a test's path carries its describe titles.
    let scoped = name;
    if (d.kind === "test") {
      for (const title of suiteTitles(d.outer).reverse()) scoped = `describe ${title} > ${scoped}`;
    }
    let path = parent ? `${parent.path}::${scoped}` : scoped;
    const n = (seen.get(path) ?? 0) + 1; seen.set(path, n);
    if (n > 1) path += `#${n}`; // overloads, duplicate tests
    const toks = leaves(d.outer, { keep: spec.suppression });
    const body = d.def.childForFieldName("body");
    const initializer = d.def.childForFieldName("value");
    const fnBody = initializer && FUNCTION_VALUE_TYPES.has(initializer.type) ? initializer.childForFieldName("body") : undefined;
    const e: Entity = {
      path, name, kind: d.kind, parent: parent?.path ?? null,
      exported: spec.exported(d.outer, { name, parent: parent ? parent.exported : undefined }),
      text: d.outer.text,
      startLine: d.outer.startPosition.row + 1, endLine: d.outer.endPosition.row + 1,
      tokens: h(toks.map((t) => t.text).join("\u0001")),
      suppressions: suppressionsOf(toks),
      shape: h(toks.map((t) => (t.startIndex === d.name.startIndex ? "<name>" : t.text)).join("\u0001")),
      header: (body ? text.slice(d.outer.startIndex, body.startIndex) : d.outer.text).replace(/\s+/g, " ").trim(),
    };
    if (fnBody) e.initializerHeader = text.slice(d.outer.startIndex, fnBody.startIndex).replace(/\s+/g, " ").trim();
    out.push(e);
    stack.push({ end: d.outer.endIndex, e });
  }
  // Code outside every definition (imports, top-level statements) is one pseudo-entity per file,
  // so a changed import or side effect is never invisible.
  const tops = out.filter((e) => !e.parent).map((e) => defs.find((d) => d.outer.startPosition.row + 1 === e.startLine)!.outer);
  const rest = leaves(tree.rootNode, { keep: spec.suppression }).filter((token) => !tops.some((o) => token.startIndex >= o.startIndex && token.endIndex <= o.endIndex));
  if (rest.length) {
    const toks = rest.map((t) => t.text).join("\u0001");
    // Every row a top-level token spans, not only where it starts or ends: a multi-line string is one token.
    const codeRows = new Set<number>();
    for (const token of rest) for (let row = token.startPosition.row; row <= token.endPosition.row; row++) codeRows.add(row);
    const rows = [...codeRows].sort((a, b) => a - b);
    const textLines = text.split("\n");
    const rowTexts = rows.map((row) => textLines[row]);
    const importNodes = tree.rootNode.children.filter((node) => spec.importStatement(node));
    function isImport(token: Node): boolean {
      return importNodes.some((o) => token.startIndex >= o.startIndex && token.endIndex <= o.endIndex);
    }
    const statementTokens = rest.filter((t) => !isImport(t));
    // Units come from a parse with conflict markers blanked: a marker glued to the next statement is a syntax error there.
    const masked = maskConflictMarkers(text);
    const maskedRoots = masked === text ? tree.rootNode.children : parser.parse(masked)!.rootNode.children;
    const markerRows = new Set(text.split("\n").flatMap((line, row) => (CONFLICT_MARKER.test(line) ? [row] : [])));
    const unitTokens = statementTokens.filter((t) => !markerRows.has(t.startPosition.row));
    out.push({ path: "<top-level>", name: "<top-level>", kind: "module", parent: null, exported: false,
      text: rowTexts.join("\n"), startLine: rows[0] + 1, endLine: rows[rows.length - 1] + 1,
      lines: rows.map((r) => r + 1),
      parts: {
        imports: partOf(rest.filter(isImport), { text }),
        statements: { ...partOf(statementTokens, { text }), units: statementUnits(unitTokens, { roots: maskedRoots, tops, markerRows }) },
      },
      tokens: h(toks), shape: h(toks), header: "", suppressions: suppressionsOf(rest) });
  }
  return out;
}

interface SyntaxTreeOptions {
  text: string;
}

/** The syntax tree of one file's text, or undefined when no grammar covers the file. */
export async function syntaxTree(file: string, options: SyntaxTreeOptions): Promise<Tree | undefined> {
  const spec = langFor(file);
  if (!spec) return undefined;
  const { parser } = await load(spec);
  return parser.parse(options.text) ?? undefined;
}

export const supported = LANGS.flatMap((l) => l.exts);
