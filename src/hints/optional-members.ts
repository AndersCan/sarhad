import type { Node } from "web-tree-sitter";
import { syntaxTree } from "../entities.ts";

interface OnlyOptionalAddedOptions {
  after?: string;
}

/** A declaration's kind, header text and members, read from its syntax tree. */
interface Shape {
  kind: string;
  header: string;
  members: string[];
  /** Each member's node, kept so an added one can be checked for its `?`. */
  nodes: Node[];
  /** Each member's name, read from the tree, so an added member can be checked for a clash. */
  names: string[];
}

const OPTIONAL_KINDS = new Set(["property_signature", "method_signature"]);
const PLAIN_NAME_KINDS = new Set(["property_identifier", "identifier"]);

/** The one top-level interface or object type alias in a text, or undefined for anything else. */
async function shapeOf(text: string): Promise<Shape | undefined> {
  const tree = await syntaxTree("decl.d.ts", { text });
  if (!tree || tree.rootNode.hasError) return undefined;
  const top = tree.rootNode.namedChildren;
  if (top.length !== 1 || !top[0]) return undefined;
  const declaration = top[0].type === "export_statement" ? top[0].namedChildren[0] : top[0];
  if (!declaration) return undefined;
  let body: Node | undefined;
  if (declaration.type === "interface_declaration") {
    body = declaration.childForFieldName("body") ?? undefined;
    if (body?.type !== "interface_body") return undefined;
  } else if (declaration.type === "type_alias_declaration") {
    body = declaration.childForFieldName("value") ?? undefined;
    if (body?.type !== "object_type") return undefined;
  } else {
    return undefined;
  }
  const header = top[0].text.slice(0, body.startIndex - top[0].startIndex).replace(/\s+/g, " ").trim();
  const nodes: Node[] = [];
  // JSDoc comments that tsc keeps in the declaration text are not members.
  for (const child of body.namedChildren) if (child && child.type !== "comment") nodes.push(child);
  const members = nodes.map((child) => child.text.replace(/[;,]\s*$/, "").trim());
  const names: string[] = [];
  for (const child of nodes) {
    const name = child.childForFieldName("name");
    // Only plain identifiers are compared by text: `a`, `"a"` and `'a'` name the same member, so any other spelling is unsupported.
    if (!name || !PLAIN_NAME_KINDS.has(name.type)) return undefined;
    names.push(name.text);
  }
  return { kind: declaration.type, header, members, nodes, names };
}

/**
 * Whether `after` differs from `before` only by new optional members of the same interface or object type:
 * the header is unchanged, every old member survives unchanged, and each added member is an optional property
 * or method. Anything else, including identical texts, is false.
 */
export async function onlyOptionalAdded(before: string | undefined, options: OnlyOptionalAddedOptions): Promise<boolean> {
  if (before === undefined || options.after === undefined) return false;
  const old = await shapeOf(before);
  const now = await shapeOf(options.after);
  if (!old || !now) return false;
  if (old.kind !== now.kind || old.header !== now.header) return false;
  // Each old member must match a distinct member of `after`; the members left over are the added ones.
  const used = new Set<number>();
  for (const member of old.members) {
    const index = now.members.findIndex((text, position) => text === member && !used.has(position));
    if (index < 0) return false;
    used.add(index);
  }
  const added = now.nodes.filter((_, index) => !used.has(index));
  if (added.length === 0) return false;
  // An added member that reuses another member's name redeclares it, so it is not a plain addition.
  const clash = now.names.some((name, index) => now.names.some((other, position) => position !== index && other === name && (!used.has(index) || !used.has(position))));
  if (clash) return false;
  return added.every((node) => OPTIONAL_KINDS.has(node.type) && node.children.some((child) => child?.type === "?"));
}
