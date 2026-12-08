// One entry per language: grammar, definitions query, and what "exported" means.
// A new language is one entry here plus a .scm file; no other code changes.
import { existsSync, readFileSync } from "node:fs";
import { basename } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import type { Node } from "web-tree-sitter";

const req = createRequire(import.meta.url);

/** An installed package carries its grammars in grammars/ (copied by the build); a checkout reads them from node_modules. */
function grammar(specifier: string): string {
  const bundled = fileURLToPath(new URL(`../grammars/${basename(specifier)}`, import.meta.url));
  return existsSync(bundled) ? bundled : req.resolve(specifier);
}
const queryText = (name: string) => readFileSync(new URL(`../queries/${name}.scm`, import.meta.url), "utf8");

export type LangSpec = {
  id: string;
  exts: string[];
  wasm: string;
  query: string;
  // Nodes that wrap a definition and belong to its text (export, decorators, `const x =`).
  wrappers: Set<string>;
  // Is this top-level-or-member definition part of the public surface? `outer` is the
  // definition including its wrappers; `parentExported` is the containing entity's answer.
  exported(outer: Node, name: string, parentExported: boolean | null): boolean;
  // Comments that silence a checker. They count as code, so adding one is never a cosmetic edit.
  suppression?: RegExp;
};

const TS_SUPPRESSION = /@ts-ignore\b|@ts-expect-error\b|@ts-nocheck\b|\beslint-disable/;

interface TsExportedOptions {
  name: string;
  parent: boolean | null;
}

/**
 * A top-level declaration is exported by its own `export`, by a shared `export const a = 1, b = 2`,
 * or by an `export { name }` list in the same file (a list with `from` re-exports another module).
 */
function tsExported(outer: Node, options: TsExportedOptions): boolean {
  const { name, parent } = options;
  if (parent !== null) return parent;
  if (outer.type === "export_statement") return true;
  if (outer.type === "variable_declarator" && outer.parent?.parent?.type === "export_statement") return true;
  return outer.tree.rootNode.children.some(
    (statement) =>
      statement.type === "export_statement" &&
      !statement.childForFieldName("source") &&
      (statement.children.find((child) => child.type === "export_clause")?.children ?? []).some(
        (spec) => spec.type === "export_specifier" && spec.childForFieldName("name")?.text === name,
      ),
  );
}

export const LANGS: LangSpec[] = [
  {
    id: "typescript",
    exts: [".ts", ".mts", ".cts"],
    wasm: grammar("tree-sitter-typescript/tree-sitter-typescript.wasm"),
    query: queryText("typescript"),
    wrappers: new Set(["export_statement", "ambient_declaration", "lexical_declaration", "variable_declaration"]),
    exported: (outer, name, parent) => tsExported(outer, { name, parent }),
    suppression: TS_SUPPRESSION,
  },
  {
    id: "tsx",
    exts: [".tsx"],
    wasm: grammar("tree-sitter-typescript/tree-sitter-tsx.wasm"),
    query: queryText("typescript"),
    wrappers: new Set(["export_statement", "ambient_declaration", "lexical_declaration", "variable_declaration"]),
    exported: (outer, name, parent) => tsExported(outer, { name, parent }),
    suppression: TS_SUPPRESSION,
  },
  {
    id: "python",
    exts: [".py", ".pyi"],
    wasm: grammar("tree-sitter-python/tree-sitter-python.wasm"),
    query: queryText("python"),
    wrappers: new Set(["decorated_definition", "expression_statement"]),
    exported: (_o, name, parent) => (parent ?? true) && (!name.startsWith("_") || /^__\w+__$/.test(name)),
    // flake8 reads `# NOQA` in any case, so the pattern does too.
    suppression: /\btype:\s*ignore\b|\bnoqa\b|\bpyright:\s*ignore\b|\bpylint:\s*disable\b/i,
  },
  {
    id: "zig",
    exts: [".zig"],
    wasm: grammar("@tree-sitter-grammars/tree-sitter-zig/tree-sitter-zig.wasm"),
    query: queryText("zig"),
    wrappers: new Set([]),
    // Fields of a pub container are public; declarations need their own `pub`.
    exported: (outer, _n, parent) =>
      outer.type === "container_field" ? !!parent : outer.children.some((c) => c?.type === "pub"),
    // No suppression comment syntax yet.
  },
];

export const langFor = (path: string) => LANGS.find((l) => l.exts.some((e) => path.endsWith(e)));
