// Language-neutral entity extraction on tree-sitter.
import { Language, type Node, Parser, Query, type Tree } from "web-tree-sitter";
import { createHash } from "node:crypto";
import { LANGS, langFor, type LangSpec } from "./lang.ts";

type EntityPart = {
  text: string;
  tokens: string;
  /** Statements part only: one hash per top-level statement, in file order. */
  units?: string[];
  /** The 1-based lines its code sits on; absent when it has none. */
  lines?: number[];
};

type TopSource = Pick<Entity, "path" | "top">;

/** The path of the top-level entity an entity is in: its own for a top-level one. */
export function topOf(entity: TopSource): string {
  return entity.top ?? entity.path.split("::")[0];
}

export type Entity = {
  path: string;       // qualified name inside the file: "Options::strict"
  name: string;
  kind: string;
  parent: string | null;
  /** The path of the top-level entity it is in, its own for a top-level one; absent when that is the path itself up to the first `::`. A test title may hold a `::` too. */
  top?: string;
  exported: boolean;
  text: string;       // definition including wrappers (export, decorators)
  startLine: number;  // 1-based
  endLine: number;
  /** For `<top-level>`, the 1-based lines its code sits on; its startLine..endLine range holds other entities too. */
  lines?: number[];
  /** For `<top-level>`, its import lines and its other statements, each with its own text and token hash. */
  parts?: { imports: EntityPart; statements: EntityPart };
  tokens: string;     // hash of leaf tokens without ordinary comments: equal means cosmetic-only edit
  /** How many leaf tokens `tokens` hashes; absent for a whole file. */
  size?: number;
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

interface Token {
  node: Node;
  /** Its text with its place in the tree: a statement moved to another block (a Python dedent) is an edit, not formatting. */
  key: string;
}

/** Where a node sits: how deep below the root, and its parent's type. */
interface Place {
  depth: number;
  parent: string;
}

/** Leaf tokens under `root`; comments are dropped unless they are the language's suppressions, and so is Python's `\` at a line end. */
function leaves(root: Node, spec: LangSpec): Token[] {
  const out: Token[] = [];
  function walk(node: Node, place: Place): void {
    const comment = isComment(node);
    if (comment && !spec.suppression?.test(node.text)) return;
    if (node.type === "line_continuation") return;
    const isLeaf = comment || node.childCount === 0 || spec.textNodes?.has(node.type);
    if (isLeaf) {
      out.push({ node, key: `${place.depth} ${place.parent} ${node.text}` });
      return;
    }
    for (const child of node.children) walk(child, { depth: place.depth + 1, parent: node.type });
  }
  walk(root, { depth: 0, parent: "" });
  return out;
}

function hashOf(tokens: Token[]): string {
  const keys = tokens.map((token) => token.key);
  return h(keys.join("\u0001"));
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

function suppressionsOf(tokens: Token[]): string[] {
  const found: string[] = [];
  for (const { node } of tokens) if (isComment(node)) found.push(node.text.trim());
  return found;
}

interface PartOfOptions {
  text: string; // the whole file's text
}

/** The text lines a top-level token list sits on (every row each token spans), and the hash of its token texts. */
function partOf(tokens: Token[], options: PartOfOptions): EntityPart {
  if (!tokens.length) return { text: "", tokens: "" };
  const codeRows = new Set<number>();
  for (const { node } of tokens) for (let row = node.startPosition.row; row <= node.endPosition.row; row++) codeRows.add(row);
  const textLines = options.text.split("\n");
  const rows = [...codeRows].sort((a, b) => a - b);
  const rowTexts: string[] = [];
  for (const row of rows) rowTexts.push(textLines[row]);
  return { text: rowTexts.join("\n"), tokens: hashOf(tokens), lines: rows.map((row) => row + 1) };
}

interface StatementUnitsOptions {
  roots: Node[]; // the root node's children, in document order
  tops: Node[]; // outer nodes of the top-level entities
  markerRows: Set<number>; // rows holding a conflict marker
}

// Git's marker forms: `<<<<<<< label`, bare `=======`, `>>>>>>> label`, `||||||| base`; longer under a conflict-marker-size attribute.
const CONFLICT_MARKER = /^(?:<{7,}(?: .*)?|={7,}|>{7,}(?: .*)?|\|{7,}(?: .*)?)$/m;

/** Same text with every conflict marker line blanked (spaces, newlines kept), so offsets and rows stay put. */
function maskConflictMarkers(text: string): string {
  return text.replace(new RegExp(CONFLICT_MARKER.source, "gm"), (line) => line.replace(/[^\n]/g, " "));
}

/** One hash per root child that holds statement tokens and no top-level entity or syntax error; any other root child gives none. */
function statementUnits(tokens: Token[], options: StatementUnitsOptions): string[] {
  const groups = new Map<number, string[]>();
  let root = 0;
  for (const token of tokens) {
    while (root < options.roots.length - 1 && options.roots[root].endIndex < token.node.endIndex) root++;
    const texts = groups.get(root) ?? [];
    texts.push(token.key);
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
  // The root of a blank file is a leaf itself, and no code.
  if (text.trim() === "") return [];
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
  const tops: Node[] = [];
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
    const toks = leaves(d.outer, spec);
    const body = d.def.childForFieldName("body");
    const initializer = d.def.childForFieldName("value");
    const fnBody = initializer && FUNCTION_VALUE_TYPES.has(initializer.type) ? initializer.childForFieldName("body") : undefined;
    const e: Entity = {
      path, name, kind: d.kind, parent: parent?.path ?? null,
      exported: spec.exported(d.outer, { name, parent: parent ? parent.exported : undefined }),
      text: d.outer.text,
      startLine: d.outer.startPosition.row + 1, endLine: d.outer.endPosition.row + 1,
      tokens: hashOf(toks),
      size: toks.length,
      suppressions: suppressionsOf(toks),
      shape: hashOf(toks.map((token) => (token.node.startIndex === d.name.startIndex ? { node: token.node, key: "<name>" } : token))),
      header: (body ? text.slice(d.outer.startIndex, body.startIndex) : d.outer.text).replace(/\s+/g, " ").trim(),
    };
    const top = parent ? topOf(parent) : path;
    if (top !== topOf({ path })) e.top = top;
    if (fnBody) e.initializerHeader = text.slice(d.outer.startIndex, fnBody.startIndex).replace(/\s+/g, " ").trim();
    out.push(e);
    if (!parent) tops.push(d.outer);
    stack.push({ end: d.outer.endIndex, e });
  }
  // Code outside every definition (imports, top-level statements) is one pseudo-entity per file,
  // so a changed import or side effect is never invisible.
  function outsideTops(token: Token): boolean {
    const { node } = token;
    return !tops.some((top) => node.startIndex >= top.startIndex && node.endIndex <= top.endIndex);
  }
  const rest = leaves(tree.rootNode, spec).filter(outsideTops);
  if (rest.length) {
    const tokens = hashOf(rest);
    // Every row a top-level token spans, not only where it starts or ends: a multi-line string is one token.
    const codeRows = new Set<number>();
    for (const { node } of rest) for (let row = node.startPosition.row; row <= node.endPosition.row; row++) codeRows.add(row);
    const rows = [...codeRows].sort((a, b) => a - b);
    const textLines = text.split("\n");
    const rowTexts = rows.map((row) => textLines[row]);
    const importNodes = tree.rootNode.children.filter((node) => spec.importStatement(node));
    function isImport(token: Token): boolean {
      const { node } = token;
      return importNodes.some((statement) => node.startIndex >= statement.startIndex && node.endIndex <= statement.endIndex);
    }
    const statementTokens = rest.filter((t) => !isImport(t));
    // Units come from a parse with conflict markers blanked: a marker glued to the next statement is a syntax error there.
    const masked = maskConflictMarkers(text);
    const maskedTree = masked === text ? tree : parser.parse(masked);
    const maskedRoot = (maskedTree ?? tree).rootNode;
    const unitTokens = leaves(maskedRoot, spec).filter((token) => outsideTops(token) && !isImport(token));
    const markerRows = new Set(text.split("\n").flatMap((line, row) => (CONFLICT_MARKER.test(line) ? [row] : [])));
    out.push({ path: "<top-level>", name: "<top-level>", kind: "module", parent: null, exported: false,
      text: rowTexts.join("\n"), startLine: rows[0] + 1, endLine: rows[rows.length - 1] + 1,
      lines: rows.map((r) => r + 1),
      parts: {
        imports: partOf(rest.filter(isImport), { text }),
        statements: { ...partOf(statementTokens, { text }), units: statementUnits(unitTokens, { roots: maskedRoot.children, tops, markerRows }) },
      },
      tokens, shape: tokens, header: "", suppressions: suppressionsOf(rest) });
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
