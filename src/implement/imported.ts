// The declarations a stub uses from the repository's other files, shown beside it: its contract is half told without them.
import type { Context } from "../split/pack.ts";
import { type Entity, extract, syntaxTree } from "../entities.ts";
import { declarationRows, type FileOptions } from "./context.ts";
import { langFor } from "../lang.ts";

/** The repository as a split reads it; injected, so the rules are tested without a disk. */
export interface RepoSource {
  /** Every tracked or untracked file that is not ignored, by path from the repository's top. */
  files: ReadonlySet<string>;
  /** A file's text, or undefined when it cannot be read as text. */
  read: (file: string) => string | undefined;
}

/** One name an import statement binds. */
export interface ImportBinding {
  /** The name in the importing file. */
  local: string;
  /** The name in the imported file: the same, what an `as` renames, or `default`. */
  imported: string;
  /** The path as written: `./types.ts`. */
  specifier: string;
}

export interface ImportBindingsOptions {
  text: string;
}

/**
 * The names a TypeScript or JavaScript file's import statements bind, in written order, each with its specifier as written.
 * Namespace, side-effect, `require` and re-export statements bind nothing; other languages give none.
 */
export async function importBindings(file: string, options: ImportBindingsOptions): Promise<ImportBinding[]> {
  // No grammar covers .js here, so JavaScript is parsed with the TSX grammar, which reads its import statements alike.
  const grammarFile = JS_EXTENSIONS.some((each) => file.endsWith(each)) ? `${file}.tsx` : file;
  const id = langFor(grammarFile)?.id;
  if (id !== "typescript" && id !== "tsx") return [];
  const tree = await syntaxTree(grammarFile, { text: options.text });
  if (tree === undefined) return [];
  const bindings: ImportBinding[] = [];
  for (const statement of tree.rootNode.children) {
    if (statement.type !== "import_statement") continue;
    const clause = statement.children.find((child) => child.type === "import_clause");
    const source = statement.children.find((child) => child.type === "string");
    if (clause === undefined || source === undefined) continue;
    const specifier = source.children.find((child) => child.type === "string_fragment")?.text ?? "";
    for (const part of clause.children) {
      if (part.type === "identifier") bindings.push({ local: part.text, imported: "default", specifier });
      if (part.type !== "named_imports") continue;
      for (const named of part.children.filter((child) => child.type === "import_specifier")) {
        const names = named.namedChildren.filter((child) => child.type !== "type");
        const imported = names[0]?.text;
        const local = names[names.length - 1]?.text;
        if (imported === undefined || local === undefined) continue;
        bindings.push({ local, imported, specifier });
      }
    }
  }
  return bindings;
}

export interface ResolveImportOptions {
  /** The importing file, by path from the repository's top. */
  from: string;
  files: ReadonlySet<string>;
}

/**
 * The repository file a relative import means, or undefined when it is not relative, leaves the repository, or matches no file.
 * The first candidate in `files` wins, tried in the order TypeScript's resolver uses (`.js` swapped for `.ts`, then extensions added, then `index` files).
 */
export function resolveImport(specifier: string, options: ResolveImportOptions): string | undefined {
  if (!specifier.startsWith("./") && !specifier.startsWith("../")) return undefined;
  const target = resolveImportPath(specifier, { from: options.from });
  if (target === undefined) return undefined;
  const candidates = [target];
  const swapped = JS_EXTENSIONS.find((each) => target.endsWith(each));
  if (swapped !== undefined) {
    const stem = target.slice(0, -swapped.length);
    candidates.push(...TS_EXTENSIONS.map((each) => stem + each));
  }
  candidates.push(...ADDED_EXTENSIONS.map((each) => target + each), ...INDEX_FILES.map((each) => target + each));
  return candidates.find((each) => options.files.has(each));
}

const JS_EXTENSIONS = [".js", ".jsx", ".mjs", ".cjs"];
const TS_EXTENSIONS = [".ts", ".tsx", ".mts", ".cts"];
const ADDED_EXTENSIONS = [".ts", ".tsx", ".mts", ".cts", ".d.ts", ".js", ".jsx"];
const INDEX_FILES = ["/index.ts", "/index.tsx", "/index.js"];

interface ResolveImportPathOptions {
  from: string;
}

/** The repository path a relative specifier names from `options.from`, or undefined when it leads out of the repository. */
function resolveImportPath(specifier: string, options: ResolveImportPathOptions): string | undefined {
  const parts = options.from.split("/").slice(0, -1);
  for (const part of specifier.split("/")) {
    if (part === "" || part === ".") continue;
    if (part !== "..") {
      parts.push(part);
      continue;
    }
    if (parts.length === 0) return undefined;
    parts.pop();
  }
  return parts.length === 0 ? undefined : parts.join("/");
}

export interface ImportedOptions {
  /** The file whose stub uses the names. */
  file: string;
  /** What that file imports. */
  bindings: ImportBinding[];
  source: RepoSource;
}

/**
 * The declarations behind the `used` names `options.file` imports from the repository, each with `from`, its file. Every top-level
 * entity of the imported name is shown (`declarationRows`: types whole, else by signature), then the types of that file its rows name, one step only.
 */
export async function importedDeclarations(used: Set<string>, options: ImportedOptions): Promise<Context[]> {
  const importedByFile = new Map<string, string[]>();
  for (const binding of options.bindings) {
    if (!used.has(binding.local)) continue;
    const file = resolveImport(binding.specifier, { from: options.file, files: options.source.files });
    if (file === undefined) continue;
    importedByFile.set(file, [...(importedByFile.get(file) ?? []), binding.imported]);
  }
  const jobs: Promise<Context[]>[] = [];
  for (const [file, imported] of importedByFile) {
    jobs.push(importedDeclarationsOfFile({ file, imported, source: options.source }));
  }
  const perFile = await Promise.all(jobs);
  return perFile.flat();
}

interface ImportedDeclarationsOfFileOptions {
  file: string;
  imported: string[];
  source: RepoSource;
}

/** The declarations `imported` names in one file, then the types of that file its shown rows name. */
async function importedDeclarationsOfFile(options: ImportedDeclarationsOfFileOptions): Promise<Context[]> {
  const { file, imported, source } = options;
  const text = source.read(file);
  if (text === undefined) return [];
  const entities = await extract(file, text);
  if (entities === null) return [];
  const lines = text.split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  const fileOptions: FileOptions = { entities, lines };
  const picked = new Map<number, Entity>();
  for (const entity of entities) {
    const isImported = importedDeclarationsIsTop(entity) && imported.includes(entity.name);
    if (isImported) picked.set(entity.startLine, entity);
  }
  let shownText = "";
  for (const entity of picked.values()) {
    for (const row of declarationRows(entity, fileOptions)) shownText += `${row.text}\n`;
  }
  for (const entity of entities) {
    if (!importedDeclarationsIsTop(entity) || picked.has(entity.startLine)) continue;
    const isWholeKind = importedDeclarationsWholeKinds.has(entity.kind);
    const isNamedInShown = importedDeclarationsNamedIn(shownText, { name: entity.name });
    if (isWholeKind && isNamedInShown) picked.set(entity.startLine, entity);
  }
  const sorted = [...picked.values()].sort((left, right) => left.startLine - right.startLine);
  const found: Context[] = [];
  for (const entity of sorted) found.push({ name: entity.path, rows: declarationRows(entity, fileOptions), from: file });
  return found;
}

/** A top-level declaration of a file, not the `<top-level>` code entity. */
function importedDeclarationsIsTop(entity: Entity): boolean {
  return entity.parent === null && entity.path !== "<top-level>";
}

const importedDeclarationsWholeKinds = new Set(["interface", "type", "enum"]);

interface ImportedDeclarationsNamedInOptions {
  name: string;
}

/** Whether `options.name` occurs in `text` as a whole identifier. */
function importedDeclarationsNamedIn(text: string, options: ImportedDeclarationsNamedInOptions): boolean {
  const escaped = options.name.replace(/\$/g, "\\$");
  return new RegExp(`(?<![\\p{ID_Continue}$])${escaped}(?![\\p{ID_Continue}$])`, "u").test(text);
}
