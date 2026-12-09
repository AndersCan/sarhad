import { callerUnits, fileCallerUnits, MENTION_MARK, NO_MARK } from "./units.ts";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { type Row, unitOf } from "../split/pack.ts";
import assert from "node:assert/strict";
import { join } from "node:path";
import type { Span } from "./symbol.ts";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { tmpdir } from "node:os";

const FILE = "src/app.ts";

/** A shown line that names the symbol. */
function mention(line: number) {
  return (text: string): Row => ({ text: MENTION_MARK + text, line });
}

/** A shown line that does not name the symbol. */
function plain(line: number) {
  return (text: string): Row => ({ text: NO_MARK + text, line });
}

function runGit(cwd: string) {
  return (args: string[]): void => {
    const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
    spawnSync("git", args, { cwd, encoding: "utf8", timeout: 60_000, env });
  };
}

function write(repo: string, files: Record<string, string>): void {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(repo, path, ".."), { recursive: true });
    writeFileSync(join(repo, path), text);
  }
}

/** A repository whose base commit holds `files`. */
function repoWith(files: Record<string, string>): string {
  const repo = mkdtempSync(join(tmpdir(), "sarhad-units-"));
  runGit(repo)(["init", "-q", "-b", "main"]);
  write(repo, files);
  runGit(repo)(["add", "-A"]);
  runGit(repo)(["commit", "-qm", "base"]);
  return repo;
}

function inRepo(files: Record<string, string>) {
  return async (body: (repo: string) => Promise<void>): Promise<void> => {
    const repo = repoWith(files);
    try {
      await body(repo);
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  };
}

function unitsOf(text: string) {
  return fileCallerUnits(FILE, { text, name: "git", skip: [] });
}

function unitsSkipping(text: string) {
  return (skip: Span[]) => fileCallerUnits(FILE, { text, name: "git", skip });
}

const GIT_TS = "export function git(args: string): string {\n  return args.trim();\n}\n";
const APP_TS = 'import { git } from "./git";\n\nexport function status(): string {\n  return git("status");\n}\n';
const appImportUnit = unitOf({ file: "src/app.ts", entities: ["<top-level>"], rows: [mention(1)('import { git } from "./git";')] });
const appStatusUnit = unitOf({
  file: "src/app.ts",
  entities: ["status"],
  rows: [plain(3)("export function status(): string {"), mention(4)('  return git("status");'), plain(5)("}")],
});

// fileCallerUnits: rules of the file's own units

test("fileCallerUnits: a file no grammar covers gives no units", async () => {
  const text = "# git\n\nRun `git()` to start.\n";
  assert.deepEqual(await fileCallerUnits("docs/git.md", { text, name: "git", skip: [] }), []);
});

test("fileCallerUnits: a file that never names the symbol gives no units", async () => {
  const text = 'const gitRoot = 1;\n// git\nconst label = "git";\nexport const Git = gitRoot;\n';
  assert.deepEqual(await unitsOf(text), []);
});

const THREE_FUNCTIONS = "function a() {\n  return git();\n}\nfunction b() {\n  return git();\n}\nfunction c() {\n  return git();\n}\n";

test("fileCallerUnits: a skip span excludes a mention on its first and on its last line", async () => {
  assert.deepEqual(await unitsSkipping(THREE_FUNCTIONS)([{ start: 2, end: 5 }]), [
    unitOf({ file: FILE, entities: ["c"], rows: [plain(7)("function c() {"), mention(8)("  return git();"), plain(9)("}")] }),
  ]);
});

test("fileCallerUnits: a skip span does not exclude a mention on the line before its start or after its end", async () => {
  assert.deepEqual(await unitsSkipping(THREE_FUNCTIONS)([{ start: 3, end: 4 }]), [
    unitOf({ file: FILE, entities: ["a"], rows: [plain(1)("function a() {"), mention(2)("  return git();"), plain(3)("}")] }),
    unitOf({ file: FILE, entities: ["b"], rows: [plain(4)("function b() {"), mention(5)("  return git();"), plain(6)("}")] }),
    unitOf({ file: FILE, entities: ["c"], rows: [plain(7)("function c() {"), mention(8)("  return git();"), plain(9)("}")] }),
  ]);
});

const TWO_CALLS = "function a() {\n  git();\n  git();\n}\n";

test("fileCallerUnits: a mention inside a skip span is shown plain in its unit", async () => {
  assert.deepEqual(await unitsSkipping(TWO_CALLS)([{ start: 2, end: 2 }]), [
    unitOf({ file: FILE, entities: ["a"], rows: [plain(1)("function a() {"), plain(2)("  git();"), mention(3)("  git();"), plain(4)("}")] }),
  ]);
});

test("fileCallerUnits: two mentions in one entity make one unit that names it once", async () => {
  assert.deepEqual(await unitsOf(TWO_CALLS), [
    unitOf({ file: FILE, entities: ["a"], rows: [plain(1)("function a() {"), mention(2)("  git();"), mention(3)("  git();"), plain(4)("}")] }),
  ]);
});

test("fileCallerUnits: enclosures that share a line merge into one unit naming both", async () => {
  const text = "function b() {\n  return git();\n} function c() {\n  return git();\n}\n";
  assert.deepEqual(await unitsOf(text), [
    unitOf({
      file: FILE,
      entities: ["b", "c"],
      rows: [plain(1)("function b() {"), mention(2)("  return git();"), plain(3)("} function c() {"), mention(4)("  return git();"), plain(5)("}")],
    }),
  ]);
});

test("fileCallerUnits: merging repeats until no two enclosures overlap, so a chain becomes one unit", async () => {
  const text = "function a() {\n  return git();\n} function b() {\n  return git();\n} function c() {\n  return git();\n}\n";
  assert.deepEqual(await unitsOf(text), [
    unitOf({
      file: FILE,
      entities: ["a", "b", "c"],
      rows: [
        plain(1)("function a() {"),
        mention(2)("  return git();"),
        plain(3)("} function b() {"),
        mention(4)("  return git();"),
        plain(5)("} function c() {"),
        mention(6)("  return git();"),
        plain(7)("}"),
      ],
    }),
  ]);
});

test("fileCallerUnits: entities that start on one line are named in the file's order", async () => {
  const text = "function a() { git(); } function b() { git(); }\n";
  assert.deepEqual(await unitsOf(text), [
    unitOf({ file: FILE, entities: ["a", "b"], rows: [mention(1)("function a() { git(); } function b() { git(); }")] }),
  ]);
});

test("fileCallerUnits: rows keep a carriage return, and a final newline adds no row", async () => {
  const text = "function a() {\r\n  return git();\r\n}\r\n";
  assert.deepEqual(await unitsOf(text), [
    unitOf({ file: FILE, entities: ["a"], rows: [plain(1)("function a() {\r"), mention(2)("  return git();\r"), plain(3)("}\r")] }),
  ]);
});

test("fileCallerUnits: top-level code is named <top-level>, and an entity's line ends its run", async () => {
  const text = 'import { git } from "./git";\nimport { run } from "./run";\nfunction main() {\n  return run();\n}\n';
  assert.deepEqual(await unitsOf(text), [
    unitOf({
      file: FILE,
      entities: ["<top-level>"],
      rows: [mention(1)('import { git } from "./git";'), plain(2)('import { run } from "./run";')],
    }),
  ]);
});

test("fileCallerUnits: a multi-line import is one top-level unit", async () => {
  const text = 'import {\n  git,\n  run,\n} from "./git.ts";\n';
  assert.deepEqual(await unitsOf(text), [
    unitOf({ file: FILE, entities: ["<top-level>"], rows: [plain(1)("import {"), mention(2)("  git,"), plain(3)("  run,"), plain(4)('} from "./git.ts";')] }),
  ]);
});

test("fileCallerUnits: a blank or comment line ends a run of top-level lines", async () => {
  const text = 'import { git } from "./a";\n// note\nimport { git } from "./b";\n\nimport { git } from "./c";\n';
  assert.deepEqual(await unitsOf(text), [
    unitOf({ file: FILE, entities: ["<top-level>"], rows: [mention(1)('import { git } from "./a";')] }),
    unitOf({ file: FILE, entities: ["<top-level>"], rows: [mention(3)('import { git } from "./b";')] }),
    unitOf({ file: FILE, entities: ["<top-level>"], rows: [mention(5)('import { git } from "./c";')] }),
  ]);
});

test("fileCallerUnits: a mention in a method names the class that holds it", async () => {
  const text = "class Repo {\n  open() {\n    return git();\n  }\n}\n";
  assert.deepEqual(await unitsOf(text), [
    unitOf({
      file: FILE,
      entities: ["Repo"],
      rows: [plain(1)("class Repo {"), plain(2)("  open() {"), mention(3)("    return git();"), plain(4)("  }"), plain(5)("}")],
    }),
  ]);
});

// callerUnits: refusals, in the order the contract checks them

test("callerUnits: a symbol file not in the repository is refused", async () => {
  await inRepo({ "src/git.ts": GIT_TS })(async (repo) => {
    assert.deepEqual(await callerUnits(repo, { symbol: { file: "src/nope.ts", name: "git" }, patterns: [] }), {
      ok: false,
      message: "--symbol src/nope.ts: no such file in the repository",
    });
  });
});

test("callerUnits: a symbol file that is a symbolic link is refused as no regular file", async () => {
  await inRepo({ "src/git.ts": GIT_TS })(async (repo) => {
    symlinkSync("git.ts", join(repo, "src/link.ts"));
    runGit(repo)(["add", "-A"]);
    assert.deepEqual(await callerUnits(repo, { symbol: { file: "src/link.ts", name: "git" }, patterns: [] }), {
      ok: false,
      message: "--symbol src/link.ts: no such file in the repository",
    });
  });
});

test("callerUnits: a missing symbol file is refused before sarhad checks whether it parses", async () => {
  await inRepo({ "src/git.ts": GIT_TS })(async (repo) => {
    assert.deepEqual(await callerUnits(repo, { symbol: { file: "docs/git.md", name: "git" }, patterns: [] }), {
      ok: false,
      message: "--symbol docs/git.md: no such file in the repository",
    });
  });
});

test("callerUnits: a symbol file no grammar covers is refused with the definitions message", async () => {
  await inRepo({ "docs/git.md": "# git\n" })(async (repo) => {
    assert.deepEqual(await callerUnits(repo, { symbol: { file: "docs/git.md", name: "git" }, patterns: [] }), {
      ok: false,
      message: "--symbol docs/git.md: sarhad does not parse this kind of file",
    });
  });
});

test("callerUnits: a symbol with no top-level entity of that name in its file is refused", async () => {
  await inRepo({ "src/git.ts": GIT_TS })(async (repo) => {
    assert.deepEqual(await callerUnits(repo, { symbol: { file: "src/git.ts", name: "gitx" }, patterns: [] }), {
      ok: false,
      message: "--symbol src/git.ts::gitx: src/git.ts has no top-level gitx",
    });
  });
});

// callerUnits: which files are searched, and the units they give

test("callerUnits: each file that names the symbol gives its call-site units, in file order", async () => {
  await inRepo({ "src/git.ts": GIT_TS, "src/app.ts": APP_TS })(async (repo) => {
    assert.deepEqual(await callerUnits(repo, { symbol: { file: "src/git.ts", name: "git" }, patterns: [] }), {
      ok: true,
      units: [appImportUnit, appStatusUnit],
    });
  });
});

test("callerUnits: the symbol's own definition lines are not call sites, a call inside its file is", async () => {
  const fresh = "export function git(args: string): string {\n  return args.trim();\n}\n\nexport function fresh(): string {\n  return git(\"fresh\");\n}\n";
  await inRepo({ "src/git.ts": fresh })(async (repo) => {
    assert.deepEqual(await callerUnits(repo, { symbol: { file: "src/git.ts", name: "git" }, patterns: [] }), {
      ok: true,
      units: [
        unitOf({
          file: "src/git.ts",
          entities: ["fresh"],
          rows: [plain(5)("export function fresh(): string {"), mention(6)('  return git("fresh");'), plain(7)("}")],
        }),
      ],
    });
  });
});

test("callerUnits: another file's function of the same name is a call site, its own name included", async () => {
  const other = 'export function git(): string {\n  return "other";\n}\n';
  await inRepo({ "src/git.ts": GIT_TS, "src/other.ts": other })(async (repo) => {
    assert.deepEqual(await callerUnits(repo, { symbol: { file: "src/git.ts", name: "git" }, patterns: [] }), {
      ok: true,
      units: [
        unitOf({
          file: "src/other.ts",
          entities: ["git"],
          rows: [mention(1)("export function git(): string {"), plain(2)('  return "other";'), plain(3)("}")],
        }),
      ],
    });
  });
});

test("callerUnits: a symbol with no call site gives no units", async () => {
  await inRepo({ "src/git.ts": GIT_TS, "src/util.ts": "export const n = 1;\n" })(async (repo) => {
    assert.deepEqual(await callerUnits(repo, { symbol: { file: "src/git.ts", name: "git" }, patterns: [] }), { ok: true, units: [] });
  });
});

test("callerUnits: a file whose path holds a * or ? is not searched", async () => {
  await inRepo({ "src/git.ts": GIT_TS, "src/app.ts": APP_TS, 'src/a*b.ts': 'git("glob");\n' })(async (repo) => {
    assert.deepEqual(await callerUnits(repo, { symbol: { file: "src/git.ts", name: "git" }, patterns: [] }), {
      ok: true,
      units: [appImportUnit, appStatusUnit],
    });
  });
});

test("callerUnits: a symbolic link in the file list is not searched", async () => {
  await inRepo({ "src/git.ts": GIT_TS, "src/app.ts": APP_TS })(async (repo) => {
    symlinkSync("app.ts", join(repo, "src/app-link.ts"));
    runGit(repo)(["add", "-A"]);
    assert.deepEqual(await callerUnits(repo, { symbol: { file: "src/git.ts", name: "git" }, patterns: [] }), {
      ok: true,
      units: [appImportUnit, appStatusUnit],
    });
  });
});

test("callerUnits: a tracked file deleted from the work tree is not searched", async () => {
  await inRepo({ "src/git.ts": GIT_TS, "src/app.ts": APP_TS, "src/gone.ts": 'git("gone");\n' })(async (repo) => {
    rmSync(join(repo, "src/gone.ts"));
    assert.deepEqual(await callerUnits(repo, { symbol: { file: "src/git.ts", name: "git" }, patterns: [] }), {
      ok: true,
      units: [appImportUnit, appStatusUnit],
    });
  });
});

test("callerUnits: a file under .scopes/ is not searched", async () => {
  await inRepo({ "src/git.ts": GIT_TS, "src/app.ts": APP_TS, ".scopes/run.ts": 'git("scope");\n' })(async (repo) => {
    assert.deepEqual(await callerUnits(repo, { symbol: { file: "src/git.ts", name: "git" }, patterns: [] }), {
      ok: true,
      units: [appImportUnit, appStatusUnit],
    });
  });
});

test("callerUnits: a git-ignored untracked file is not searched", async () => {
  await inRepo({ "src/git.ts": GIT_TS, "src/app.ts": APP_TS, ".gitignore": "vendor/\n" })(async (repo) => {
    write(repo, { "vendor/lib.ts": 'git("vendor");\n' });
    assert.deepEqual(await callerUnits(repo, { symbol: { file: "src/git.ts", name: "git" }, patterns: [] }), {
      ok: true,
      units: [appImportUnit, appStatusUnit],
    });
  });
});

test("callerUnits: an untracked file that is not ignored is searched", async () => {
  await inRepo({ "src/git.ts": GIT_TS, "src/app.ts": APP_TS })(async (repo) => {
    write(repo, { "src/fresh.ts": 'git("fresh");\n' });
    assert.deepEqual(await callerUnits(repo, { symbol: { file: "src/git.ts", name: "git" }, patterns: [] }), {
      ok: true,
      units: [
        appImportUnit,
        appStatusUnit,
        unitOf({ file: "src/fresh.ts", entities: ["<top-level>"], rows: [mention(1)('git("fresh");')] }),
      ],
    });
  });
});

test("callerUnits: a file with a NUL byte is not searched", async () => {
  await inRepo({ "src/git.ts": GIT_TS, "src/app.ts": APP_TS, "src/bin.ts": 'git("bin");\u0000\n' })(async (repo) => {
    assert.deepEqual(await callerUnits(repo, { symbol: { file: "src/git.ts", name: "git" }, patterns: [] }), {
      ok: true,
      units: [appImportUnit, appStatusUnit],
    });
  });
});

test("callerUnits: a file no grammar covers is not searched", async () => {
  await inRepo({ "src/git.ts": GIT_TS, "src/app.ts": APP_TS, "docs/notes.md": 'git("notes");\n' })(async (repo) => {
    assert.deepEqual(await callerUnits(repo, { symbol: { file: "src/git.ts", name: "git" }, patterns: [] }), {
      ok: true,
      units: [appImportUnit, appStatusUnit],
    });
  });
});

test("callerUnits: with patterns, only files whose path one of them matches are searched", async () => {
  await inRepo({ "src/git.ts": GIT_TS, "src/app.ts": APP_TS, "lib/use.ts": 'git("lib");\n' })(async (repo) => {
    assert.deepEqual(await callerUnits(repo, { symbol: { file: "src/git.ts", name: "git" }, patterns: [/^lib\//] }), {
      ok: true,
      units: [unitOf({ file: "lib/use.ts", entities: ["<top-level>"], rows: [mention(1)('git("lib");')] })],
    });
  });
});

test("callerUnits: files are searched in JavaScript's default string order", async () => {
  await inRepo({ "src/git.ts": GIT_TS, "src/a.ts": 'git("x");\n', "src/B.ts": 'git("x");\n' })(async (repo) => {
    assert.deepEqual(await callerUnits(repo, { symbol: { file: "src/git.ts", name: "git" }, patterns: [] }), {
      ok: true,
      units: [
        unitOf({ file: "src/B.ts", entities: ["<top-level>"], rows: [mention(1)('git("x");')] }),
        unitOf({ file: "src/a.ts", entities: ["<top-level>"], rows: [mention(1)('git("x");')] }),
      ],
    });
  });
});

test("callerUnits: a repository folder below the work tree gives paths from the work tree's top", async () => {
  await inRepo({ "src/git.ts": GIT_TS, "src/app.ts": APP_TS })(async (repo) => {
    assert.deepEqual(await callerUnits(join(repo, "src"), { symbol: { file: "src/git.ts", name: "git" }, patterns: [] }), {
      ok: true,
      units: [appImportUnit, appStatusUnit],
    });
  });
});
