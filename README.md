# sarhad

A change report for after a swarm of coding agents has worked in one shared working
tree. It lists what changed, entity by entity (functions, classes, interfaces, members),
and flags every change that no agent was scoped to make. No LLM, nothing per edit: run
`start` before the swarm and `check` after.

```
src/parse.ts
  ! Options            sig
      api: …ns { trim: boolean; … → …ns { trim: boolean; strict?: boolean; …
  ! parseHeader        sig
      api: …ng; value: string; }… → …ng; value: string; } | null…
  + helperX            new, unexported
tests/parse.test.ts
  ~ parsesEmpty        body +1/-1         CREEP (scope is append-only) suspect: tests
src/app.ts
  ~ main               body +1/-1         CREEP (no scope claims it)
cosmetic only, ignored: src/format.ts::pad
tsc: +3 errors  src/app.ts:5 TS2345, tests/parse.test.ts:5 TS18047, tests/parse.test.ts:10 TS18047
WARN parseHeader sig changed; mentioned outside every scope in src/app.ts
WARN new tsc error outside every scope: src/app.ts:5 TS2345
result: 2 CREEP, 3 new errors
```

## Use

Node 22.18 or later. Install the latest release as a global command:

```sh
npm install -g https://github.com/AndersCan/sarhad/releases/latest/download/sarhad.tgz
```

Run the same command again to update. The package is compiled JavaScript with its
grammars inside, so it needs no build tools. In a checkout, `npm ci` and then
`node src/cli.ts` runs the TypeScript sources directly.

```sh
sarhad scopes <repo> [--json]     # after writing .scopes: exit 1 if two agents' scopes collide
sarhad start <repo>               # before the swarm: records the base, checks it once
# ... agents work ...
sarhad check <repo> [--json]      # after: report; exit 1 on any CREEP or new compiler error
sarhad rebase <onto> <repo>       # after a git rebase onto <onto>: move the base there
sarhad split <mode> <repo> --max-tokens <n>   # cut a review, conflicts, an implementation or call sites into chunks
```

Exit codes: 0 nothing flagged, 1 CREEP or new compiler errors (`check`) or an ERROR
(`scopes`), 2 usage error or could not run.
A bare `sarhad` with no command is a usage error (exit 2), so a gate that runs it without one fails.
`sarhad --help` lists the options; `sarhad --version` prints the version.

`start` records the base commit. If the tree is dirty it commits a snapshot of it,
untracked files included, without touching HEAD, the index or the stash. Since the tree
is the base at that moment, it runs the language plugins in place and caches their result
in `.git/sarhad/`, so `check` only compiles the current tree.

`start` refuses (exit 2) when the tree has uncommitted edits to files no scope covers, since they would be folded into the base unchecked. Commit or discard them, or add them to a scope, then run `start` again. With no scopes written, or only in-scope edits pending, `start` runs as before.

## Rebase

When the branch moves onto a newer upstream mid-swarm (`git rebase main`), the base
`start` recorded is behind it, and `check` would report every upstream commit as the
agents' work. `sarhad rebase main` moves the base onto `main`, compiles it from a
checkout of that commit, and keeps the scopes `start` recorded. Running `start` again
instead would take the agents' own commits as the base and report clean.

It refuses (exit 2) unless `<onto>` holds the old base and HEAD is on `<onto>`, so the
base only moves forward onto a commit the branch really sits on, and when `start` took
the base with uncommitted edits, which no rebase carries: run `check` before rebasing then.

## Scopes

One file per agent, `.scopes/<agent>.yaml`. Everything else is denied.

```yaml
src/parse.ts:
  edit: [parseHeader, Options]   # may modify these top-level entities (and their members)
  add: true                      # may add new entities
tests/parse.test.ts: append      # may add entities, may not change existing ones
src/new-feature/**: any          # anything goes
```

- Files an agent creates under an `add` or `any` scope belong to it.
- A rename needs the old and new name in `edit`; a move needs `edit` on the old file and
  `add` (or `append`) on the new one, both in the same agent's scope.
- Imports and other top-level statements are one `<top-level>` entity per file, allowed
  for any agent scoped to that file.
- Globs: `**/` matches zero or more directories, so `src/**/util.ts` matches `src/util.ts` and
  `src/a/util.ts`, not `src/my-util.ts`. Scopes written against the old behaviour now report
  such files as CREEP; widen the glob (`src/**/*util.ts`) to keep them.
  `**` must be a whole path segment: `src/a**/util.ts` is refused (exit 2), since `**` glued to a name
  would also claim `src/abc/util.ts`. Use `src/a*/util.ts` instead.
- A change two agents may make is flagged OVERLAP by `check`, after the fact.
- `sarhad scopes` finds the same planning bug before any agent runs. It expands each glob
  against `git ls-files` and, per file, reports ERROR when two agents' `edit` lists share a
  name or an `any` scope overlaps another agent's scope, and WARN when two agents may both
  `add`/`append` there (their new names may collide) or a glob matches no tracked file (a
  typo). An exact path with no `*` or `?`, in a folder that holds tracked files, is a file
  still to be created and gets no WARN; one in a folder that does not exist is a WARN. `start`
  prints the same findings but does not fail.

## Split

`split` cuts a piece of work into chunks that each fit one agent's context, so a swarm
can be planned before it runs. It prints one line per unit; `--json` gives the same as
data; `--out <dir>` writes `chunk-NN.md` per chunk, the instructions and the code
itself, ready to hand to an agent. It first removes the `chunk-NN.md` and `chunk-NN.yaml`
files a run before left in `<dir>`, and leaves them out of the split when `<dir>` is in
the repo; a later split with no `--out` sees them, so keep `<dir>` outside the repo or
git-ignored. A chunk file git tracks is never removed or overwritten: a run that would
write one exits 2. When `--path` matches none of what the mode finds, the result says so
(in `--json`, `"pathMatchedNone": true`).

```sh
sarhad split review    [<repo>] --max-tokens 8000 [--base main] [--tiers tiers.yaml]
sarhad split conflict  [<repo>] --max-tokens 8000
sarhad split implement [<repo>] --max-tokens 8000 [--path 'src/**'] --out plan/
sarhad split callers   [<repo>] --symbol src/git.ts::git --max-tokens 8000 [--path 'src/**'] --out plan/
```

```
chunk 1 high ~2292 tokens
  src/args.ts:1-23  Command, USAGE  ~592  (Command: exported, declaration changed)
  src/scopes.ts:15-21  globRe  ~229  (globRe: exported, declaration changed)
chunk 2 mid ~4109 tokens
  src/git.ts:52-81  fileChanges, diffWorkingTree, workingPatch  ~1177  (code changed)
result: 2 chunks, ~6401 tokens in 3 units, at most 8000 per chunk
```

- **review**: the diff from the merge base of `--base` and HEAD to the working tree
  (untracked files included; no `--base` means uncommitted changes), one unit per hunk,
  named by the entities whose lines it adds or removes (its context lines do not count;
  an entity moved to another file names the hunks in both). Each unit gets a tier from
  those: `high` when it changes an exported declaration, removes or moves an exported
  entity, or adds a suppression comment; `low`
  when only formatting or comments changed; `mid` otherwise. A chunk holds one tier, so
  each can go to a different reviewer. `--tiers` takes a YAML file that forces tiers by
  path and gives each tier the instruction its chunks carry:

  ```yaml
  high:
    paths: ["src/**/*.ts", "!**/*.test.ts"]
    note: Read every caller of a changed signature; check each error path.
  low:
    paths: ["docs/**", "**/*.md"]
    note: Skim for typos and broken links only.
  ```

  A glob starting with `!` takes paths away from its tier: a path is in a tier when one
  of its plain globs matches and none of its `!` globs does, in any order. A tier with
  only `!` globs is refused. A path named by several tiers goes to `high`, then `low`,
  then `mid`. `!` is for tiers files only, not `.scopes`.

- **conflict**: each `<<<<<<<` … `>>>>>>>` block in the unmerged files (markers as long
  as the file's `conflict-marker-size` attribute), with three lines around it, named by
  the definitions it sits in.
- **implement**: the files to work in (with no `--path`, every file in a language sarhad
  parses, untracked ones too), tiled by top-level entity; the lines before an entity
  (imports, comments) go with it. Each chunk also gets a scope, and `--out` writes it as
  `chunk-NN.yaml`: copy those into `.scopes/` and `sarhad scopes` finds no ERROR. A file a
  chunk holds whole is `any`. A file spread over chunks gives each entity to one chunk,
  the one with the first part that shows it, in `edit`, and `add` to the chunk with the
  file's first lines; a file with no entities is `any` for that chunk alone. A chunk
  holding only later parts of an entity may not change them: its file says so, and
  shows that code for context. Symlinks and submodules are skipped.
- **callers**: the call sites of one top-level entity, `--symbol <file>::<name>` (`<file>`
  from the repository's top), so a change to it can be carried to every caller in
  parallel. A call site is a line that names it as a whole identifier, outside comments
  and strings (`git(`, `x.git`, `{ git }`, `import { git }`), in a tracked or untracked
  file in a language sarhad parses; the match is by name, not by binding, so a different
  `git` counts too. Each unit is the top-level entity that holds such lines (a class
  for a call in one of its methods), or the run of import and other top-level lines
  that does; the symbol's own definition is not a caller. Units go into chunks in file
  and line order, never cut: an entity larger than the budget is a chunk of its own,
  over the budget, with a WARN. In the chunk file a line that names the symbol starts
  with `> `, every other with two spaces. `--out` also writes `chunk-NN.yaml`, a scope
  that lets the chunk `edit` exactly its entities, with no `add`: copy those into
  `.scopes/` and `sarhad scopes` finds no ERROR, and `check` flags an edit outside
  them. Top-level lines (imports) are open to every chunk scoped to the file. A file
  whose path holds `*` or `?` is not searched, since a scope would read it as a glob.

  ```
  $ sarhad split callers . --symbol src/git.ts::git --max-tokens 2000 --path src/cli.ts
  chunk 1 ~1824 tokens
    src/cli.ts:7-20  <top-level>  ~396
    src/cli.ts:57-63  findingsOf  ~227
    src/cli.ts:116-165  start  ~1159
  chunk 2 ~380 tokens
    src/cli.ts:173-181  linkNodeModules  ~290
  chunk 3 ~4628 tokens
    src/cli.ts:183-349  check  ~4537
  WARN chunk 3 is ~4628 tokens, over --max-tokens 2000
  result: 3 chunks, ~6832 tokens in 5 units, at most 2000 per chunk
  ```

The budget covers the whole chunk file: instructions, headings and code. A file that fits
stays in one chunk; a larger one is split between units, and a unit larger than the
budget is cut into line ranges (`part 1/3`), with a WARN for each entity that spreads over
chunks. A tier's note counts only against its own chunks. Chunks are filled in path
order, each file going to the first one with room; a file spread over chunks keeps its
line order, so its later units never go before its earlier ones.

Token counts are an estimate, with no tokenizer: a token per four letters of a word,
three digits, each symbol, and each line break or indentation run. Code lands near three
characters per token, prose near four or five; expect it within about a fifth of a real
count, and leave headroom in `--max-tokens` for the agent's own prompt.

## Report marks

| Mark | Meaning |
|---|---|
| `+` | added |
| `-` | deleted |
| `~` | body changed, with its line delta (`+3/-1`) |
| `!` | exported, and its signature or inferred API changed |
| `>` | renamed or moved |

Edits that change only whitespace, formatting or comments are listed as cosmetic and
never flagged. Suppression comments are the exception: they count as code, so an added
`// @ts-ignore`, `@ts-expect-error`, `@ts-nocheck` or `eslint-disable` (Python: `type: ignore`,
`noqa`, `pyright: ignore`, `pylint: disable`) is a modification, CREEP when out of scope, and always a `WARN new suppression in
<file>::<entity>`, in scope too (the WARN does not change the exit code). The patterns live
per language in `src/lang.ts`, so only TypeScript and Python files get the WARN; other files
are compared as one unit.

## How it works

- **Entities** come from tree-sitter (`web-tree-sitter`, WebAssembly grammars) and one
  definitions query per language in `queries/`. A language is an entry in `src/lang.ts`
  plus a `.scm` file: TypeScript/TSX, Python and Zig today.
- **Matching** is by qualified name (`Options::strict`). Leftover deletes and adds with
  the same token shape (name blanked) become renames, or moves across files. Equal token
  streams with different text mean the edit was cosmetic.
- **Plugins** add what syntax cannot see. Each one returns a public-API dump and a list of
  compiler errors for one checkout; the core diffs base against now. The TypeScript plugin
  runs TypeScript 7 once with declaration emit, which gives both: the `.d.ts` shows
  inferred types (a body edit that turns `Header` into `Header | null` is an API change),
  and `.d.ts.map` maps each declaration back to its source. Errors are matched by file,
  code and message, not line, since edits shift lines.
- **Size**: each `--json` change row has `linesAdded` and `linesRemoved`, a line diff of
  the entity's text (all lines for an added or deleted one). When the changed middle of a
  very large entity passes 4 million line pairs, it counts as replaced whole: an upper
  bound, not an exact diff. sarhad enforces no budget;
  it is there for whoever planned the task sizes.
- **Warnings**: new compiler errors in files outside every scope (evidence), and files
  outside every scope that mention a changed signature's name (a textual hint).

## Status

Prototype. `npm test` runs the acceptance test and the CLI tests (`test/cli.test.ts`).
The acceptance test is a fixture repo, three scopes and a scripted fake swarm (an
in-scope edit, an edited test under append-only, an unrelated edit, an inferred
return-type change, a reformat). It expects two CREEPs, the return type
as an API change, the reformat ignored and exit code 1.
`npm test` then runs `src/cli.test.ts`, one test per hand-tested edge case.

Not yet:

- Python and Zig plugins (pyright `--outputjson`; `zig build test`). Their files get
  entity diffs and scope checks, but no API or error checks.
- `tsc -b` for project references; `--incremental`.
- Timing on a real-size repo.
- Attributing creep to a specific agent (needs a per-agent edit log). Until then a CREEP
  in a file that exactly one agent's scope matches names that agent as `suspect`
  (`suspect: <agent>` in the text line and the `--json` row). It is a heuristic, not
  attribution: any agent could have made the edit, and with zero or several agents
  scoped to the file no suspect is named.
- The worktree fallback (base cache missing) links only the top-level `node_modules`.

## Releasing

Bump `version` in `package.json` in a pull request. When that change merges to `main`,
the release workflow publishes `v<version>` with `sarhad.tgz` attached, after the typecheck
and tests pass. A merge that does not change the version publishes nothing.
