import type { Node } from "web-tree-sitter";
import { syntaxTree } from "../entities.ts";

interface ImplementsTypeOptions {
  text: string;
  /** The type's exported name. */
  name: string;
}

/** Whether a class in the file implements the named type, by its own name, an import alias or a namespace. A file no grammar covers is matched as text. */
export async function implementsType(file: string, options: ImplementsTypeOptions): Promise<boolean> {
  const { text, name } = options;
  const tree = await syntaxTree(file, { text });
  if (!tree) return namedAfterImplements(text, { name });
  const names = new Set([name]);
  for (const specifier of tree.rootNode.descendantsOfType("import_specifier")) {
    const alias = specifier?.childForFieldName("alias")?.text;
    if (alias !== undefined && specifier?.childForFieldName("name")?.text === name) names.add(alias);
  }
  const clauses = tree.rootNode.descendantsOfType("implements_clause");
  return clauses.some((clause) => clause?.namedChildren.some((type) => type !== null && names.has(typeName(type))) ?? false);
}

/** `Options`, `Options<T>` and `types.Options` are all named Options. */
function typeName(type: Node): string {
  const named = type.childForFieldName("name");
  return named ? typeName(named) : type.text;
}

interface NamedAfterImplementsOptions {
  name: string;
}

function namedAfterImplements(text: string, options: NamedAfterImplementsOptions): boolean {
  const escaped = options.name.replaceAll("$", String.raw`\$`);
  return new RegExp(String.raw`\bimplements\b[^{]*(?<![\w$])${escaped}(?![\w$])`).test(text);
}
