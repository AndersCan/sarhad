// Acceptance tests for callerUnits (src/callers/find.ts), written from its contract before the body exists.
import assert from "node:assert/strict";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { callerUnits, type CallerUnitsOptions } from "./find.ts";
import type { SymbolRef } from "./symbol.ts";
import { MENTION_MARK, NO_MARK } from "./units.ts";
import { type FakeCall, fakeSession } from "../lsp/fake-session.ts";
import { unitOf } from "../split/pack.ts";

function uri(path: string): string {
  return pathToFileURL(path).href;
}

/** The warning a listed TypeScript file gets when its name holds * or ?, so the call names it. */
function skipped(file: string): string {
  return `${file}: skipped, a file name with * or ? is not supported`;
}

interface SiteOptions {
  line: number;
  character: number;
}

/** A server site at a 0-based position in a file of the repository (`src/...`). */
function site(file: string, options: SiteOptions) {
  const { line, character } = options;
  return {
    uri: uri(`/repo/${file}`),
    range: { start: { line, character }, end: { line, character: character + 3 } },
  };
}

const MATH = "export function add(a: number, b: number): number {\n  return a + b;\n}\n";
const APP =
  'import { add } from "./math.ts";\n\nexport function total(xs: number[]): number {\n  return xs.reduce((sum, x) => add(sum, x), 0);\n}\n';
const ZETA = 'import { add } from "./math.ts";\n\nexport function seven(): number {\n  return add(3, 4);\n}\n';
const UTIL = 'import { add } from "./math.ts";\n\nexport function three(): number {\n  return add(1, 2);\n}\n';
const OVERLOADS =
  "export function add(a: number): number;\nexport function add(a: number, b?: number): number {\n  return a + (b ?? 0);\n}\n";

const declaration = site("src/math.ts", { line: 0, character: 16 });

/** The references answer that names the declaration and one import and one use in app.ts. */
const APP_REFERENCES = [
  declaration,
  site("src/app.ts", { line: 0, character: 9 }),
  site("src/app.ts", { line: 3, character: 31 }),
];

const appUnit = unitOf({
  file: "src/app.ts",
  rows: [
    { text: `${NO_MARK}export function total(xs: number[]): number {`, line: 3 },
    { text: `${MENTION_MARK}  return xs.reduce((sum, x) => add(sum, x), 0);`, line: 4 },
    { text: `${NO_MARK}}`, line: 5 },
  ],
  entities: ["total"],
});

const zetaUnit = unitOf({
  file: "src/zeta.ts",
  rows: [
    { text: `${NO_MARK}export function seven(): number {`, line: 3 },
    { text: `${MENTION_MARK}  return add(3, 4);`, line: 4 },
    { text: `${NO_MARK}}`, line: 5 },
  ],
  entities: ["seven"],
});

/** A git fake: the top is `/repo`, and `ls-files` gives the listed names NUL-joined; any other call is an error. */
function gitFor(listed: string[]): (args: string[]) => string {
  return (args) => {
    const line = args.join(" ");
    switch (line) {
      case "rev-parse --show-toplevel":
        return "/repo";
      case "ls-files -z --full-name --cached --others --exclude-standard -- :/":
        return listed.join("\0");
      default:
        throw new Error(`unexpected git call: ${line}`);
    }
  };
}

/** A server answer: references as given (undefined plays no answer), prepare gives no items, anything else no answer. */
function answerWith(found: unknown[] | undefined): (method: string, params: unknown) => unknown {
  return (method) => {
    switch (method) {
      case "textDocument/references":
        return found;
      case "textDocument/prepareCallHierarchy":
        return [];
      default:
        return undefined;
    }
  };
}

interface RunOptions {
  listed: string[];
  files: Record<string, string>;
  answer: (method: string, params: unknown) => unknown;
  symbol?: SymbolRef;
  repo?: string;
  notRegular?: string[];
  patterns?: RegExp[];
  realPath?: (path: string) => string;
  connectFails?: boolean;
}

/** Runs callerUnits over in-memory files and a fake server; reports the result, the tops connect got, and every call. */
async function run(options: RunOptions) {
  const server = fakeSession({ answer: options.answer });
  const tops: string[] = [];
  const notRegular = options.notRegular ?? [];
  const callOptions: CallerUnitsOptions = {
    symbol: options.symbol ?? { file: "src/math.ts", name: "add" },
    patterns: options.patterns ?? [],
    connect: (top) => {
      tops.push(top);
      return Promise.resolve(options.connectFails ? undefined : server.session);
    },
    git: gitFor(options.listed),
    readText: (path) => {
      if (!(path in options.files)) throw new Error(`unexpected read of ${path}`);
      return options.files[path];
    },
    isFile: (path) => path in options.files && !notRegular.includes(path.slice("/repo/".length)),
    realPath: options.realPath ?? ((path) => path),
  };
  const result = await callerUnits(options.repo ?? "/repo", callOptions);
  return { result, tops, calls: server.calls };
}

interface OpenOptions {
  text: string;
}

function open(path: string, options: OpenOptions): FakeCall {
  return {
    kind: "notify",
    method: "textDocument/didOpen",
    params: { textDocument: { uri: uri(path), languageId: "typescript", version: 1, text: options.text } },
  };
}

interface PositionOptions {
  line: number;
  character: number;
}

function references(path: string, position: PositionOptions): FakeCall {
  return {
    kind: "request",
    method: "textDocument/references",
    params: { textDocument: { uri: uri(path) }, position, context: { includeDeclaration: true } },
  };
}

function prepare(path: string, position: PositionOptions): FakeCall {
  return {
    kind: "request",
    method: "textDocument/prepareCallHierarchy",
    params: { textDocument: { uri: uri(path) }, position },
  };
}

const CLOSE: FakeCall = { kind: "close", method: "close", params: undefined };

/** The uris the server was shown, in the order they were opened. */
function shown(calls: FakeCall[]): string[] {
  const uris: string[] = [];
  for (const call of calls) {
    const params = call.params;
    const isOpenWithDocument = call.method === "textDocument/didOpen" && params instanceof Object && "textDocument" in params;
    if (!isOpenWithDocument) continue;
    const { textDocument } = params;
    const documentUri = textDocument instanceof Object && "uri" in textDocument ? textDocument.uri : undefined;
    if (typeof documentUri === "string") uris.push(documentUri);
  }
  return uris;
}

const BASE_FILES = { "/repo/src/math.ts": MATH, "/repo/src/app.ts": APP };
const BASE_LISTED = ["src/math.ts", "src/app.ts"];

/** The 0-based line of a request's `position`, or -1 when it has none. */
function positionLine(params: unknown): number {
  if (!(params instanceof Object) || !("position" in params)) return -1;
  const { position } = params;
  const hasLine = position instanceof Object && "line" in position;
  return hasLine && typeof position.line === "number" ? position.line : -1;
}

test("refuses a symbol file that no listed name gives, before reading or connecting", async () => {
  const outcome = await run({
    listed: BASE_LISTED,
    files: BASE_FILES,
    answer: answerWith(APP_REFERENCES),
    symbol: { file: "src/gone.ts", name: "add" },
  });
  assert.deepEqual(
    { result: outcome.result, tops: outcome.tops, calls: outcome.calls },
    { result: { ok: false, message: "--symbol src/gone.ts: no such file in the repository" }, tops: [], calls: [] },
  );
});

test("refuses a listed symbol file that is not a regular file with the no-such-file message", async () => {
  const outcome = await run({
    listed: BASE_LISTED,
    files: BASE_FILES,
    notRegular: ["src/math.ts"],
    answer: answerWith(APP_REFERENCES),
  });
  assert.deepEqual(
    { result: outcome.result, tops: outcome.tops, calls: outcome.calls },
    { result: { ok: false, message: "--symbol src/math.ts: no such file in the repository" }, tops: [], calls: [] },
  );
});

test("refuses a TypeScript symbol file with no top-level name using definitionsOf's message", async () => {
  const outcome = await run({
    listed: BASE_LISTED,
    files: BASE_FILES,
    answer: answerWith(APP_REFERENCES),
    symbol: { file: "src/math.ts", name: "multiply" },
  });
  assert.deepEqual(
    { result: outcome.result, tops: outcome.tops },
    {
      result: { ok: false, message: "--symbol src/math.ts::multiply: src/math.ts has no top-level multiply" },
      tops: [],
    },
  );
});

test("refuses a file no grammar covers with definitionsOf's message before the TypeScript extension check", async () => {
  const outcome = await run({
    listed: [...BASE_LISTED, "src/notes.txt"],
    files: { ...BASE_FILES, "/repo/src/notes.txt": "add the numbers\n" },
    answer: answerWith(APP_REFERENCES),
    symbol: { file: "src/notes.txt", name: "add" },
  });
  assert.deepEqual(
    { result: outcome.result, tops: outcome.tops },
    { result: { ok: false, message: "--symbol src/notes.txt: sarhad does not parse this kind of file" }, tops: [] },
  );
});

test("refuses a symbol file that is not .ts, .mts, .cts or .tsx, before connecting", async () => {
  const outcome = await run({
    listed: [...BASE_LISTED, "src/tool.py"],
    files: { ...BASE_FILES, "/repo/src/tool.py": "def run():\n    return 1\n" },
    answer: answerWith(APP_REFERENCES),
    symbol: { file: "src/tool.py", name: "run" },
  });
  assert.deepEqual(
    { result: outcome.result, tops: outcome.tops },
    {
      result: {
        ok: false,
        message: "--symbol src/tool.py::run: could not resolve callers (src/tool.py is not a TypeScript file)",
      },
      tops: [],
    },
  );
});

test("refuses when the language server did not start, after connecting at the repository's top", async () => {
  const outcome = await run({ listed: BASE_LISTED, files: BASE_FILES, answer: answerWith(APP_REFERENCES), connectFails: true });
  assert.deepEqual(
    { result: outcome.result, tops: outcome.tops, calls: outcome.calls },
    {
      result: {
        ok: false,
        message: "--symbol src/math.ts::add: could not resolve callers (the TypeScript language server did not start)",
      },
      tops: ["/repo"],
      calls: [],
    },
  );
});

test("refuses when the language server did not answer the references request, and closes the session", async () => {
  const outcome = await run({ listed: BASE_LISTED, files: BASE_FILES, answer: answerWith(undefined) });
  assert.deepEqual(
    { result: outcome.result, calls: outcome.calls },
    {
      result: {
        ok: false,
        message: "--symbol src/math.ts::add: could not resolve callers (the TypeScript language server did not answer)",
      },
      calls: [
        open("/repo/src/math.ts", { text: MATH }),
        open("/repo/src/app.ts", { text: APP }),
        references("/repo/src/math.ts", { line: 0, character: 16 }),
        CLOSE,
      ],
    },
  );
});

test("refuses when no references answer holds the declaration itself, and closes the session", async () => {
  const outcome = await run({ listed: BASE_LISTED, files: BASE_FILES, answer: answerWith([]) });
  assert.deepEqual(
    { result: outcome.result, calls: outcome.calls },
    {
      result: {
        ok: false,
        message:
          "--symbol src/math.ts::add: could not resolve callers (the TypeScript language server does not see the declaration)",
      },
      calls: [
        open("/repo/src/math.ts", { text: MATH }),
        open("/repo/src/app.ts", { text: APP }),
        references("/repo/src/math.ts", { line: 0, character: 16 }),
        prepare("/repo/src/math.ts", { line: 0, character: 16 }),
        CLOSE,
      ],
    },
  );
});

test("gives each caller line of the server's references as marked units when the declaration is named", async () => {
  const outcome = await run({ listed: BASE_LISTED, files: BASE_FILES, answer: answerWith(APP_REFERENCES) });
  assert.deepEqual(outcome.result, { ok: true, units: [appUnit] });
});

test("concatenates the units of the caller files in the files' string order, not the server's order", async () => {
  const outcome = await run({
    listed: [...BASE_LISTED, "src/zeta.ts"],
    files: { ...BASE_FILES, "/repo/src/zeta.ts": ZETA },
    answer: answerWith([
      declaration,
      site("src/zeta.ts", { line: 0, character: 9 }),
      site("src/zeta.ts", { line: 3, character: 9 }),
      site("src/app.ts", { line: 0, character: 9 }),
      site("src/app.ts", { line: 3, character: 31 }),
    ]),
  });
  assert.deepEqual(outcome.result, { ok: true, units: [appUnit, zetaUnit] });
});

test("asks the server once per definition, in span order, at the start of each name", async () => {
  const outcome = await run({
    listed: ["src/math.ts"],
    files: { "/repo/src/math.ts": OVERLOADS },
    answer: (method, params) => {
      switch (method) {
        case "textDocument/references":
          return [site("src/math.ts", { line: positionLine(params), character: 16 })];
        case "textDocument/prepareCallHierarchy":
          return [];
        default:
          return undefined;
      }
    },
  });
  assert.deepEqual(
    { result: outcome.result, calls: outcome.calls },
    {
      result: { ok: true, units: [] },
      calls: [
        open("/repo/src/math.ts", { text: OVERLOADS }),
        references("/repo/src/math.ts", { line: 0, character: 16 }),
        prepare("/repo/src/math.ts", { line: 0, character: 16 }),
        references("/repo/src/math.ts", { line: 1, character: 16 }),
        prepare("/repo/src/math.ts", { line: 1, character: 16 }),
        CLOSE,
      ],
    },
  );
});

test("takes the declaration's line as the server's line plus one when patterns leave the symbol file out of texts", async () => {
  const outcome = await run({
    listed: [...BASE_LISTED, "src/util.ts"],
    files: { ...BASE_FILES, "/repo/src/util.ts": UTIL },
    patterns: [/^src\/app\.ts$/],
    answer: answerWith([
      declaration,
      site("src/app.ts", { line: 0, character: 9 }),
      site("src/app.ts", { line: 3, character: 31 }),
      site("src/util.ts", { line: 3, character: 9 }),
    ]),
  });
  assert.deepEqual(outcome.result, { ok: true, units: [appUnit] });
});

test("gives no unit for a file the server does not name, though its text holds the symbol's name", async () => {
  const outcome = await run({
    listed: [...BASE_LISTED, "src/util.ts"],
    files: { ...BASE_FILES, "/repo/src/util.ts": UTIL },
    answer: answerWith(APP_REFERENCES),
  });
  assert.deepEqual(outcome.result, { ok: true, units: [appUnit] });
});

test("compares every path and site through the real path of the top, so a caller in the symbol's tree still counts", async () => {
  const outcome = await run({
    listed: BASE_LISTED,
    files: BASE_FILES,
    answer: answerWith(APP_REFERENCES),
    realPath: (path) => {
      const rest = path.slice("/repo".length);
      return path.startsWith("/repo") ? `/real${rest}` : path;
    },
  });
  assert.deepEqual(outcome.result, { ok: true, units: [appUnit] });
});

test("takes the top from git whatever folder repo is, and connects and reads from that top", async () => {
  const outcome = await run({
    listed: BASE_LISTED,
    files: BASE_FILES,
    answer: answerWith(APP_REFERENCES),
    repo: "/repo/src/callers",
  });
  assert.deepEqual({ result: outcome.result, tops: outcome.tops }, { result: { ok: true, units: [appUnit] }, tops: ["/repo"] });
});

test("shows the server each listed name once, in JavaScript's default string order, and drops empty names", async () => {
  const outcome = await run({
    listed: ["src/zeta.ts", "", "src/math.ts", "src/app.ts", "src/app.ts"],
    files: { ...BASE_FILES, "/repo/src/zeta.ts": ZETA },
    answer: answerWith([declaration]),
  });
  assert.deepEqual(
    { result: outcome.result, shown: shown(outcome.calls) },
    {
      result: { ok: true, units: [] },
      shown: [uri("/repo/src/math.ts"), uri("/repo/src/app.ts"), uri("/repo/src/zeta.ts")],
    },
  );
});

test("shows the server only the sources ending in .ts, .mts, .cts or .tsx", async () => {
  const outcome = await run({
    listed: ["src/math.ts", "src/app.js", "src/notes.md", "src/data.json", "src/lib.cts", "src/ok.mts", "src/view.tsx"],
    files: {
      "/repo/src/math.ts": MATH,
      "/repo/src/app.js": "export const a = 1;\n",
      "/repo/src/notes.md": "# notes\n",
      "/repo/src/data.json": "{}\n",
      "/repo/src/lib.cts": "export const b = 2;\n",
      "/repo/src/ok.mts": "export const c = 3;\n",
      "/repo/src/view.tsx": "export const d = 4;\n",
    },
    answer: answerWith([declaration]),
  });
  assert.deepEqual(
    { result: outcome.result, shown: shown(outcome.calls) },
    {
      result: { ok: true, units: [] },
      shown: [
        uri("/repo/src/math.ts"),
        uri("/repo/src/lib.cts"),
        uri("/repo/src/ok.mts"),
        uri("/repo/src/view.tsx"),
      ],
    },
  );
});

test("shows the server no listed name with * or ? in it", async () => {
  const outcome = await run({
    listed: ["src/math.ts", "src/glob*.ts", "src/what?.ts", "src/plain.ts"],
    files: {
      "/repo/src/math.ts": MATH,
      "/repo/src/glob*.ts": "export const e = 5;\n",
      "/repo/src/what?.ts": "export const f = 6;\n",
      "/repo/src/plain.ts": "export const g = 7;\n",
    },
    answer: answerWith([declaration]),
  });
  assert.deepEqual(
    { result: outcome.result, shown: shown(outcome.calls) },
    {
      result: { ok: true, units: [], warnings: [skipped("src/glob*.ts"), skipped("src/what?.ts")] },
      shown: [uri("/repo/src/math.ts"), uri("/repo/src/plain.ts")],
    },
  );
});

test("warns about each listed TypeScript file whose name holds * or ?, and no other", async () => {
  const outcome = await run({
    listed: ["src/math.ts", "src/glob*.ts", "src/what?.ts", "src/notes?.md", "src/plain.ts"],
    files: {
      "/repo/src/math.ts": MATH,
      "/repo/src/glob*.ts": "export const e = 5;\n",
      "/repo/src/what?.ts": "export const f = 6;\n",
      "/repo/src/notes?.md": "# notes\n",
      "/repo/src/plain.ts": "export const g = 7;\n",
    },
    answer: answerWith([declaration]),
  });
  assert.deepEqual(outcome.result, {
    ok: true,
    units: [],
    warnings: [skipped("src/glob*.ts"), skipped("src/what?.ts")],
  });
});

test("shows the server no file under .scopes/, which git ignores", async () => {
  const outcome = await run({
    listed: ["src/math.ts", ".scopes/copy.ts", "src/app.ts"],
    files: { ...BASE_FILES, "/repo/.scopes/copy.ts": MATH },
    answer: answerWith([declaration]),
  });
  assert.deepEqual(
    { result: outcome.result, shown: shown(outcome.calls) },
    { result: { ok: true, units: [] }, shown: [uri("/repo/src/math.ts"), uri("/repo/src/app.ts")] },
  );
});

test("shows the server no listed source that is not a regular file", async () => {
  const outcome = await run({
    listed: ["src/math.ts", "src/link.ts", "src/app.ts"],
    files: { ...BASE_FILES, "/repo/src/link.ts": APP },
    notRegular: ["src/link.ts"],
    answer: answerWith([declaration]),
  });
  assert.deepEqual(
    { result: outcome.result, shown: shown(outcome.calls) },
    { result: { ok: true, units: [] }, shown: [uri("/repo/src/math.ts"), uri("/repo/src/app.ts")] },
  );
});

test("shows the server no listed source whose text holds a NUL", async () => {
  const outcome = await run({
    listed: ["src/math.ts", "src/bin.ts", "src/app.ts"],
    files: { ...BASE_FILES, "/repo/src/bin.ts": "export const x = 1;\u0000\n" },
    answer: answerWith([declaration]),
  });
  assert.deepEqual(
    { result: outcome.result, shown: shown(outcome.calls) },
    { result: { ok: true, units: [] }, shown: [uri("/repo/src/math.ts"), uri("/repo/src/app.ts")] },
  );
});

test("shows the server every source whatever patterns say, while units come from the matching files only", async () => {
  const outcome = await run({
    listed: [...BASE_LISTED, "src/zeta.ts"],
    files: { ...BASE_FILES, "/repo/src/zeta.ts": ZETA },
    patterns: [/^src\/app\.ts$/],
    answer: answerWith(APP_REFERENCES),
  });
  assert.deepEqual(
    { result: outcome.result, shown: shown(outcome.calls) },
    {
      result: { ok: true, units: [appUnit] },
      shown: [uri("/repo/src/math.ts"), uri("/repo/src/app.ts"), uri("/repo/src/zeta.ts")],
    },
  );
});
