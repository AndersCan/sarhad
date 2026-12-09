---
title: Split
description: Cut a review, conflicts, an implementation or call sites into chunks that each fit one agent's context.
---

`split` cuts a piece of work into chunks that each fit one agent's context, so a swarm can be planned before it runs. It prints one line per unit. `--json` gives the same as data. `--out <dir>` writes `chunk-NN.md` per chunk, with the instructions and the code itself, ready to hand to an agent.

```sh
sarhad split review    [<repo>] --max-tokens 8000 [--base main] [--tiers tiers.yaml]
sarhad split conflict  [<repo>] --max-tokens 8000
sarhad split implement [<repo>] --max-tokens 8000 [--path 'src/**'] --out plan/
sarhad split callers   [<repo>] --symbol src/git.ts::git --max-tokens 8000 [--path 'src/**'] --out plan/
```

Keep `--out <dir>` outside the repo or git-ignored. Each run first removes the `chunk-NN.md` and `chunk-NN.yaml` files a previous run left in `<dir>`, and leaves them out of the split when `<dir>` is in the repo. A chunk file that git tracks is never removed or overwritten: a run that would write one exits 2.

When `--path` matches none of what the mode finds, the result says so (in `--json`, `"pathMatchedNone": true`).

## review

The diff from the merge base of `--base` and HEAD to the working tree, untracked files included. Without `--base`, it is the uncommitted changes. Each hunk is one unit, named by the entities whose lines it adds or removes. Its context lines do not count. An entity moved to another file names the hunks in both files.

Each unit gets a tier:

- `high` when it changes an exported declaration, removes or moves an exported entity, or adds a suppression comment.
- `low` when only formatting or comments changed.
- `mid` otherwise.

A chunk holds one tier, so each can go to a different reviewer. `--tiers` takes a YAML file that forces tiers by path and gives each tier the instruction its chunks carry:

```yaml
high:
  paths: ["src/**/*.ts", "!**/*.test.ts"]
  note: Read every caller of a changed signature; check each error path.
low:
  paths: ["docs/**", "**/*.md"]
  note: Skim for typos and broken links only.
```

A glob starting with `!` takes paths away from its tier. A path is in a tier when one of its plain globs matches and none of its `!` globs does, in any order. A tier with only `!` globs is refused. A path named by several tiers goes to `high`, then `low`, then `mid`. `!` is for tier files only, not `.scopes`.

## conflict

Each `<<<<<<<` … `>>>>>>>` block in the unmerged files, with three lines around it, named by the definitions it sits in. The markers are as long as the file's `conflict-marker-size` attribute.

## implement

The files to work in. With no `--path`, that is every file in a language sarhad parses, untracked ones too. Files are tiled by top-level entity. The lines before an entity, such as imports and comments, go with it. Each chunk also gets a scope. `--out` writes it as `chunk-NN.yaml`: copy those into `.scopes/`, and `sarhad scopes` finds no ERROR.

A file a chunk holds whole is `any`. A file spread over chunks gives each entity to one chunk, the one with the first part that shows it, in `edit`. It adds `add` to the chunk with the file's first lines. A file with no entities is `any` for that chunk alone. A chunk holding only later parts of an entity may not change them: its file says so and shows that code for context. Symlinks and submodules are skipped.

```
chunk 1 ~2410 tokens
  src/diff.ts:1-6  FileChange  ~179
  src/diff.ts:7  ChangeType  ~85
  src/diff.ts:8-17  Change  ~211
  src/diff.ts:18-24  wholeFile  ~156
  src/diff.ts:25-30  entities  ~146
  src/diff.ts:31-42  newSuppressionsOf  ~246
  src/diff.ts:43-47  finalNewlineChanged  ~135
  src/diff.ts:48-52  lastLine  ~120
  src/diff.ts:53-105  diffChanges  ~1295
result: 1 chunk, ~2410 tokens in 9 units, at most 8000 per chunk
```

## callers

The call sites of one top-level entity, given as `--symbol <file>::<name>`, with `<file>` counted from the repository's top. Each call site can go to a different chunk, so a change to the symbol can be carried to every caller in parallel.

A call site is a line that names the symbol as a whole identifier, outside comments and strings: `git(`, `x.git`, `{ git }` or `import { git }`. It is found in a tracked or untracked file in a language sarhad parses. The match is by name, not by binding, so a different `git` counts too.

Each unit is the top-level entity that holds such lines. For a call in one of its methods, that is the class. Otherwise it is the run of import and other top-level lines that holds the call. The symbol's own definition is not a caller. Units go into chunks in file and line order, and are never cut. An entity larger than the budget is a chunk of its own, over the budget, with a WARN.

In the chunk file, a line that names the symbol starts with `> `. Every other line starts with two spaces. `--out` also writes `chunk-NN.yaml`, a scope that lets the chunk `edit` exactly its entities, with no `add`. Copy those into `.scopes/`, and `sarhad scopes` finds no ERROR. `check` flags an edit outside them. Top-level lines (imports) are open to every chunk scoped to the file. A file whose path holds `*` or `?` is not searched, since a scope would read it as a glob.

```
chunk 1 ~711 tokens
  src/cli.ts:7-21  <top-level>  ~423
  src/cli.ts:63-69  findingsOf  ~227
chunk 2 ~1937 tokens
  src/cli.ts:132-204  start  ~1576
  src/cli.ts:212-220  linkNodeModules  ~290
chunk 3 ~1733 tokens
  src/cli.ts:229-241  snapshotOfCommit  ~389
  src/cli.ts:262-319  rebase  ~1273
chunk 4 ~4385 tokens
  src/cli.ts:321-476  check  ~4294
WARN chunk 4 is ~4385 tokens, over --max-tokens 2000
result: 4 chunks, ~8766 tokens in 7 units, at most 2000 per chunk
```

## Budgets

The budget covers the whole chunk file: instructions, headings and code. A file that fits stays in one chunk. A larger one is split between units. A unit larger than the budget is cut into line ranges (`part 1/3`), with a WARN for each entity that spreads over chunks. A tier's note counts only against its own chunks. Chunks are filled in path order, each file going to the first chunk with room. A file spread over chunks keeps its line order, so its later units never go before its earlier ones.

Token counts are an estimate, with no tokenizer. Each word counts a token per four letters, each run of three digits counts one, and each symbol, line break or indentation run counts one. Code lands near three characters per token, prose near four or five. Expect the count within about a fifth of a real one, and leave headroom in `--max-tokens` for the agent's own prompt.
