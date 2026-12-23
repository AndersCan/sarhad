// One entry per language: grammar, definitions query, and what "exported" means.
// A new language is one entry here plus a .scm file; no other code changes.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename } from "node:path";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import type { Node } from "web-tree-sitter";

const req = createRequire(import.meta.url);

const QUERY_DIR = new URL("../queries/", import.meta.url);

/** Where the grammars come from, as the module finds them; a test passes its own. */
interface GrammarOptions {
  fromCheckout?: boolean;
  exists?: (path: string) => boolean;
  resolve?: (specifier: string) => string;
}

export function unsafeGrammarExists(path: string): boolean {
  return existsSync(path);
}

/**
 * An installed package carries its grammars in grammars/ (copied by the build); a checkout reads them from node_modules.
 * A checkout runs src/*.ts, so a grammars/ copy left by an earlier build there would shadow the version package-lock pins.
 */
export function grammar(specifier: string, options: GrammarOptions = {}): string {
  const bundled = fileURLToPath(new URL(`../grammars/${basename(specifier)}`, import.meta.url));
  const fromCheckout = options.fromCheckout ?? import.meta.url.endsWith(".ts");
  const exists = options.exists ?? unsafeGrammarExists;
  const resolve = options.resolve ?? req.resolve;
  return !fromCheckout && exists(bundled) ? bundled : resolve(specifier);
}
function queryText(name: string): string {
  return readFileSync(new URL(`${name}.scm`, QUERY_DIR), "utf8");
}

/** The query files by name, in any order. */
export type QueryFiles = () => { name: string; text: string }[];

/** Each file's bytes as latin1 text, so invalid UTF-8 keeps its distinct bytes for the digest. */
export function unsafeReadQueryFiles(dir: URL = QUERY_DIR): { name: string; text: string }[] {
  return readdirSync(fileURLToPath(dir)).map((name) => ({ name, text: readFileSync(new URL(encodeURIComponent(name), dir)).toString("latin1") }));
}

/** Digest of every query file. A base snapshot cached under another revision holds entities this one would not produce. */
export function queryRevision(readQueryFiles: QueryFiles = unsafeReadQueryFiles): string {
  const hash = createHash("sha256");
  const texts = new Map(readQueryFiles().map((file) => [file.name, file.text]));
  for (const name of [...texts.keys()].sort()) hash.update(name).update("\0").update(texts.get(name) ?? "");
  return hash.digest("hex").slice(0, 12);
}

export const QUERY_REVISION: string = queryRevision();

export type LangSpec = {
  id: string;
  exts: string[];
  wasm: string;
  query: string;
  // Nodes that wrap a definition and belong to its text (export, decorators, `const x =`).
  wrappers: Set<string>;
  // Is this top-level-or-member definition part of the public surface? `outer` is the
  // definition including its wrappers; `parent` is the containing entity's answer, undefined at top level.
  exported(outer: Node, options: ExportedOptions): boolean;
  // A top-level statement that only brings names in from another module, or re-exports them.
  importStatement(node: Node): boolean;
  // Comments that silence a checker. They count as code, so adding one is never a cosmetic edit.
  suppression?: RegExp;
  // Nodes whose own text sits between their children, so the whole node is one token.
  textNodes?: Set<string>;
};

export interface ExportedOptions {
  name: string;
  parent: boolean | undefined;
}

const TS_SUPPRESSION = /@ts-ignore\b|@ts-expect-error\b|@ts-nocheck\b|\beslint-disable/;

/**
 * A top-level declaration is exported by its own `export`, by a shared `export const a = 1, b = 2`,
 * or by an `export { name }` list in the same file (a list with `from` re-exports another module),
 * or by `export default name;`.
 */
function tsExported(outer: Node, options: ExportedOptions): boolean {
  const { name, parent } = options;
  // A `#private` member or one with the `private` modifier is invisible outside its class.
  const hidden = name.startsWith("#") || outer.children.some((child) => child.type === "accessibility_modifier" && child.text === "private");
  if (parent !== undefined) return parent && !hidden;
  if (outer.type === "export_statement") return true;
  if (outer.type === "variable_declarator") {
    // `export declare const a, b` wraps the declarators in ambient_declaration, one level deeper.
    const declaration = outer.parent?.parent;
    const wrapper = declaration?.type === "ambient_declaration" ? declaration.parent : declaration;
    if (wrapper?.type === "export_statement") return true;
  }
  return outer.tree.rootNode.children.some(
    (statement) =>
      statement.type === "export_statement" &&
      !statement.childForFieldName("source") &&
      (isDefaultExportOf(statement, { name }) ||
        (statement.children.find((child) => child.type === "export_clause")?.children ?? []).some(
          (spec) => spec.type === "export_specifier" && spec.childForFieldName("name")?.text === name,
        )),
  );
}

interface IsDefaultExportOfOptions {
  name: string;
}

/** `export default name;`: a `default` keyword and an identifier with the name in the same statement. */
function isDefaultExportOf(statement: Node, options: IsDefaultExportOfOptions): boolean {
  const children = statement.children;
  return (
    children.some((child) => child.type === "default") &&
    children.some((child) => child.type === "identifier" && child.text === options.name)
  );
}

/** An `import` or an `export … from` re-export: a top-level statement that brings names in from another module. */
function tsImport(node: Node): boolean {
  return node.type === "import_statement" || (node.type === "export_statement" && node.childForFieldName("source") !== null);
}

export const LANGS: LangSpec[] = [
  {
    id: "typescript",
    exts: [".ts", ".mts", ".cts"],
    wasm: grammar("tree-sitter-typescript/tree-sitter-typescript.wasm"),
    query: queryText("typescript"),
    wrappers: new Set(["export_statement", "ambient_declaration", "lexical_declaration", "variable_declaration"]),
    exported: (outer, options: ExportedOptions) => tsExported(outer, options),
    importStatement: tsImport,
    suppression: TS_SUPPRESSION,
  },
  {
    id: "tsx",
    exts: [".tsx"],
    wasm: grammar("tree-sitter-typescript/tree-sitter-tsx.wasm"),
    query: queryText("typescript"),
    wrappers: new Set(["export_statement", "ambient_declaration", "lexical_declaration", "variable_declaration"]),
    exported: (outer, options: ExportedOptions) => tsExported(outer, options),
    importStatement: tsImport,
    suppression: TS_SUPPRESSION,
  },
  {
    id: "python",
    exts: [".py", ".pyi"],
    wasm: grammar("tree-sitter-python/tree-sitter-python.wasm"),
    query: queryText("python"),
    wrappers: new Set(["decorated_definition", "expression_statement"]),
    exported: (_o, options: ExportedOptions) => (options.parent ?? true) && (!options.name.startsWith("_") || /^__\w+__$/.test(options.name)),
    importStatement: (node) => ["import_statement", "import_from_statement", "future_import_statement"].includes(node.type),
    // flake8 reads `# NOQA` in any case, so the pattern does too.
    suppression: /\btype:\s*ignore\b|\bnoqa\b|\bpyright:\s*ignore\b|\bpylint:\s*disable\b/i,
    // An escape is a child of string_content, a nested field one of format_specifier; the text around them is not.
    textNodes: new Set(["string_content", "format_specifier"]),
  },
  {
    id: "zig",
    exts: [".zig"],
    wasm: grammar("@tree-sitter-grammars/tree-sitter-zig/tree-sitter-zig.wasm"),
    query: queryText("zig"),
    wrappers: new Set([]),
    // Fields of a pub container are public; declarations need their own `pub`.
    exported: (outer, options: ExportedOptions) =>
      outer.type === "container_field" ? !!options.parent : outer.children.some((c) => c?.type === "pub"),
    // A Zig import is a `const x = @import(...)` declaration, already an entity of its own.
    importStatement: () => false,
    // No suppression comment syntax yet.
  },
];

export const langFor = (path: string) => LANGS.find((l) => l.exts.some((e) => path.endsWith(e)));
