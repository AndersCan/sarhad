# Breaking changes

## Unreleased

- `rebase HEAD` now also refuses when no scope is recorded, when only a scope that grants nothing
  (`{}`) matches a path, and when a merge commit holds an edit made by hand. It used to move the
  base over those edits, so `check` no longer reported them. Claim the paths in a scope and run
  `start --replan`, or revert the commit.
- `rebase HEAD` now exits 2 when the branch's own commits hold any change `check` reports as CREEP,
  one in a claimed file included, and names it as `<file>::<entity>`. It used to look only at paths
  no scope claims, so the base moved over the rest and `check` was clean. Fix the change in a new
  commit, widen the scope and run `start --keep-base --replan`, or run `start` to accept it. An
  unclaimed path whose change was reverted or only formatting, and a commit of `.scopes/`, no longer
  stop it.
- `check` now exits 1 on a scope ERROR on a file added since the base, and lists it in
  `scopeErrors`, as the docs say. It used to miss a new file that only two globs match, such as
  `src/*.ts` in both scopes, and exit 0. Run `sarhad scopes`, separate the two agents' scopes on
  that file, then run `start --replan`.
- A test whose title holds a `::`, such as `a::b`, is now one entity with its whole title as its
  name: write `edit: ["test a::b"]`, as `split` does. Only `test a` used to match, which also took
  in every other title starting with `a::`. A new test with such a title now needs `add`. Rewrite a
  scope that names the shorter text.
- `check` now exits 1 with CREEP when a file sarhad does not parse, such as `.kt`, `.yml` or `.md`, is
  edited under a scope that has only `edit` names, `add` or `append` on it, as the docs say. Any of
  them used to let every edit through. Write `any` for such a file, `CHANGELOG.md: append` included.
  `scopes` and `start` warn about a scope that names only such files.
- `start` now exits 2 when edits are pending and a scope file was only renamed, as it does without
  the rename. It used to record the new name and exit 0. Commit or discard the edits first, or run
  `start --replan`, which records the new name.
- `check` no longer calls it a move when a declaration under 10 tokens, such as
  `export const a = 1;`, is gone from one file and one with another name but the same code is new
  in another. It shows a `deleted` and an `added` row. Two agents that each made one of them in
  their own scope used to get CREEP. One agent that moves and renames such a declaration now needs
  `add` for the new name.

- `edit: ["<top-level>"]` in a scope now lets the agent add, change, delete and reorder that
  file's top-level statements. The name used to grant only what any other edit name does: import
  lines. `split callers` writes it for call sites in top-level statements, where it wrote
  `edit: []`, and keeps one file's such call sites in one chunk, so its chunks can differ.
- `check` can now flag a `<top-level>` row `OVERLAP`, when two agents may change the file's
  existing statements and one names `<top-level>`. The CREEP reason for such an edit reads
  `changing existing top-level statements needs <top-level> in edit, or any, in <agent>'s scope`
  (was `... needs any in <agent>'s scope`, or `top-level statements need add in ...` under an
  edit-only scope).

- `split conflict` now writes `<top-level>` in one chunk's `edit` per file when `check` would count
  the resolution as a change to top-level statements. That chunk used to get only `append`, or its
  entity names, and its resolution was CREEP. It no longer gets `append`, so a new function that no
  side of the conflict has is CREEP there. A file's blocks with top-level statements stay in one
  chunk, over the budget or not, so chunks can differ.
- `split conflict` also names the definitions outside a block that its markers make `check` read
  otherwise, such as the function under a comment in conflict. That chunk used to get `append`, and
  its resolution was CREEP.

## 0.10.0

- `start --replan` now refuses when edits are pending and HEAD was amended or rebased off the
  recorded base. It used to replan over them with no check, so the edits were recorded in the
  new base unchecked. The refusal exits 2 and changes nothing. Commit or stash the edits, then
  run `start --replan` again. A fast-forward still needs `--keep-base --replan`.

## 0.9.0

- `check`'s `<name> sig changed; mentioned outside every scope in ...` warning now lists
  each file with the lines that name the symbol, import lines included:
  `src/a.ts:1,3,17` (was `src/a.ts`). A script that reads the file list from this
  warning needs to drop the `:<lines>` part.

## 0.8.0 (also covers 0.6.0 and 0.7.0)

- `check` no longer lets every scope on a file change its `<top-level>` code. Import and
  re-export lines need some right on the file; other top-level statements need `add`,
  `append` or `any`; a scope that grants nothing (no value, `{}`, `edit: []`) allows
  neither, so such edits are now CREEP. The `<top-level>` line reads `imports +a/-r` or
  `statements +a/-r` (was `imports/statements +a/-r`); its JSON row gains `imports` and
  `statements`, each `{ changed, linesAdded, linesRemoved }`.
- A `<<` key in a scope file is refused. YAML 1.2 reads it as a plain key, not a merge, so
  the fields it was meant to merge in (`add`, `edit`, whole globs) were dropped with no
  error. Write the fields out.
- `add` and `append` now claim only new top-level statements. Changing, deleting or
  reordering an existing one is CREEP unless the scope has `any`. A statement that holds
  an entity, such as a `describe` holding tests, or that does not parse, may still change
  under `add` or `append`.
- A scope's `add` must be `true`, `false` or name patterns such as `"total*"`. Any other
  value used to read as true when truthy (`add: 1`, `add: yes`); now it is refused, and a
  string is read as a pattern.
- `split implement`: a file spread over chunks now gives every chunk but the first an add
  pattern per entity it edits (`{ edit: [total], add: ["total*"] }`), where it used to give
  them `edit` alone. The first chunk keeps `add: true`, but a new name another chunk's
  pattern starts is that chunk's in `check`.
- `split conflict` writes a `chunk-NN.yaml` scope per chunk beside `chunk-NN.md`, and a
  tracked `chunk-NN.yaml` in `--out` now refuses the run. Each chunk file states which side of
  its blocks is which and shows each block's base, and `--json` adds `sides` and a `base` per
  unit. The notes for paths without markers name the upper and lower side instead of "one side".
- `start` refuses uncommitted edits to a file whose only matching scopes grant nothing
  (a glob with no value, `{}` or `{edit: []}`), as it refuses a file no glob names. It used
  to fold such edits into the base unchecked.
- `start --replan` after HEAD moved past the recorded base, with edits pending, now exits 2
  and changes nothing; it used to record a new base holding the edits. Use
  `start --keep-base --replan`, or commit or stash the edits first.
- `split callers` finds callers by binding, with TypeScript's language server, not by
  name: a function of the same name elsewhere is no longer a caller, and a call
  through an alias, a namespace or a re-export now is. `import` lines and re-exports
  are no longer units. The symbol's file must be `.ts`, `.mts`, `.cts` or `.tsx`; a
  Python or Zig symbol is refused with exit 2. When the server does not start, answer
  or resolve the symbol, the command exits 2 saying it could not resolve callers.

- `check` and `rebase` run the tsc plugin in the folder `start` was given, recorded
  in the base cache as `project.json` (version 1). A check from another folder used
  to compare different projects, so its API changes could be phantom or missing.
  Bases from older versions keep the old behaviour. A base whose `project.json`
  names another version is refused with exit 2: run `sarhad start` again.
- A scope file that parses to a bare scalar, such as `42`, is refused with
  `"42" is not a mapping of globs`. It used to read as a file with no rules.
  A file holding only `null`, `~` or a tagged `!!null` is refused the same way;
  only a blank or comment-only file still reads as no rules.
- A scope rule whose `edit`, `add` or other field (its name or its value) is a tagged `!!null` node, or an alias to one, is refused
  with `"null" is not a glob or a rule`. It used to read the field as no rights.
- `start` exits 2 and records nothing while the `.scopes` files do not read
  (YAML that does not parse, a glob it refuses, two files for one agent, an
  unreadable entry). It used to print `WARN scopes not checked`, record the
  base with an empty scope record and exit 0, leaving every edit after it
  unchecked. Scripts that ignored that WARN now see exit 2: fix `.scopes`, then
  run `sarhad start` again.
- The cached base snapshot under `<git dir>/sarhad/cache/` now stores paths
  relative to the repository root, whatever folder `start` ran in, as
  `<plugin>.root-paths.json`. A cache written by an earlier sarhad is ignored:
  `check` rebuilds the base from git with a `WARN` until `sarhad start` runs
  again. Old `<plugin>.json` files are not removed.
- `.scopes/` is read only from the repository root. `scopes`, `start` and
  `check` given a subdirectory used to read `<subdirectory>/.scopes/` and ignore
  the root one. Move a subdirectory's scope files to the root `.scopes/`; their
  globs already name repo-root paths.
- `it.only(...)`, `test.each([...])(...)` and test cases with a template-literal
  title are now entities, as `it("...")` is, so an edit to an existing one under
  an `append` scope is CREEP. Every declarator of `export declare const a, b` is
  exported, and an `export declare const` inside `declare namespace` is an entity.
  The query revision changes, so a base recorded by an earlier sarhad is not
  reused: `check` exits 2 and asks for `sarhad start` again.
- A scope whose value is a list, such as `src/**: [a]`, is refused: `start`
  and `check` exit 2 naming the glob and the file, `scope "src/**" in
  .scopes/a.yaml: a list is not any, append or a mapping with edit and add`.
  It used to be accepted and claim nothing, so every edit under it was CREEP.
  Write `src/**: { edit: [names] }`, `any`, or `append`.
- A scope whose value is a scalar other than `any` or `append`, such as
  `src/new.ts: add`, is refused: `scopes` and `check` exit 2 naming the glob
  and the file, `scope "src/new.ts" in .scopes/alpha.yaml: "add" is not any,
  append or a mapping`. It used to be accepted and claim nothing. Write
  `any`, `append`, or a mapping with `edit` and `add`.
- A created or deleted file with no entities (comments only, or empty) is now
  one `<file>` row (`added` or `deleted`); it used to produce no row. Created
  outside every `add`, `append` or `any` scope, or deleted outside an `any`
  scope, it is CREEP and `check` exits 1. A comment-only file moved with a heavy
  edit, which git reports as a delete and an add, is now caught this way.
- `start` and `check` given a subdirectory now snapshot and compare the whole
  work tree, as from the root. An edit outside that folder used to be left out
  of the base by `start` and missed by `check`; now it is reported, and outside
  every scope it is CREEP, so `check` exits 1.
- `start` on a base already recorded, with changed or removed scope files, now exits 2
  and names each refused agent, as `sarhad: scopes differ from the plan recorded on base <sha>: <agent> (<reason>); ...`.
  It used to print the `WARN`, keep the first record and exit 0. Restore each recorded
  scope file as it was recorded, then run `sarhad start` again.
- `start` on a clean tree whose recorded base is a snapshot on HEAD (for example after
  `git stash`) now keeps that base and its plan: new scope files are added as layers, a
  widening exits 2, and `--replan` replaces the plan with the count carried over. It used
  to record HEAD as a fresh base and drop the plan.
- `check`: when several agents' scopes on a file refuse a change, its CREEP reason (and JSON
  `why`) names them all, as `zero in no agent's edit list (fill-02, fill-03)` or `tax matches
  no agent's add patterns (a, b)`, joined with `; ` when the reasons differ. It used to name
  only one of the scopes.
- `start`'s refusal of scope files that differ from the record now reads
  `sarhad: scopes differ from the plan recorded on base <sha>: ...; undo or narrow those scope
  changes, ...`, where 0.7.0 read `scopes would widen base <sha>: ...; undo or narrow those scope
  files, ...`: a removed scope file is no widening. The per-agent reasons are unchanged.
- A scope layer that would claim a change the recorded scopes leave CREEP (a new child under a
  container parent) is now refused by `start` with `<agent> (claims <file>::<entity>, which the
  recorded scopes leave CREEP)`, exit 2; `start --replan` counts it as a replan instead of a
  quiet layer. It used to be added and the CREEP turned into claimed work.
- `check`'s plan hint on a base HEAD has moved past names `sarhad start --keep-base --replan`,
  since a plain `--replan` there records a new base.

## 0.5.0

- The release workflow refuses to run from any ref but `main`, failing with
  `releases publish from main only`. A manual run from a branch used to publish
  a release. Dispatch it from `main`, after the change merges.
- Two scope files naming one agent, such as `.scopes/alpha.yaml` beside
  `.scopes/alpha.yml`, are refused with
  `both name agent alpha; keep one file per agent`. `scopes` exits 2 for it.
  `check` exits 2 too when the duplicate exists at `start`, because `start`
  records the scopes. A duplicate added after `start` is not in that record, so
  `check` reports `result: clean` and exits 0; only `scopes` reports it. They
  used to be read as one agent's scopes with the duplicate silent. Delete one of
  the two files, commit, and run `sarhad start` again.

## 0.4.0

- `start` exits 2 when `.scopes` is written and the tree has uncommitted edits
  to files no scope covers. It used to record them in the base, where `check`
  could never report them. Commit or discard them, or add them to a scope, then
  run `start` again.
- Exported `declare const` and `let` in `.d.ts` output are now API entries, so
  an exported constant whose type or value changes appears in `apiChanges`. A base
  recorded by an earlier sarhad is not reused: `check` exits 2 and asks for
  `sarhad start` again, which rebuilds the snapshot under the new query revision.
  Old cache directories under `<git dir>/sarhad/cache/` are not removed.

## 0.3.0

- `split review` run from a subdirectory, or given one as `<repo>`, now
  reviews the whole repository. It used to leave out every change outside that
  folder, committed ones included.
- A declaration exported through an `export { name }` list, or one of several
  declarators in `export const a = 1, b = 2`, now counts as exported:
  `split review` tiers a change to its declaration `high`, and `check` marks it
  as a signature change (`!`).
- A declaration exported through `export default name;` now counts as exported,
  so `split review` tiers a change to its declaration `high`, and `check` marks
  it as a signature change (`!`).
- `check` and `split review` now see an edit inside a multi-line string or
  template literal outside every definition (a `<top-level>` change); `check`
  used to miss it, so such an edit outside every scope is now CREEP.
- A file moved with `mv` outside every scope is now CREEP: `check` exits 1
  (it used to report clean). A pure rename with no edits is a `moved` row.
- Two agents whose scopes both name one planned new file (an exact path not yet
  tracked) with a shared edit name, or one `any` scope, is now an `ERROR`, so
  `check` exits 1. Such plans passed as clean before. Give each agent its own
  file, or give the names disjoint `edit` lists.
- `split --out <dir>` now exits 2 and writes nothing when a chunk file it
  would write is tracked by git; it used to overwrite it. `split review` no
  longer leaves tracked `chunk-NN.md` files in `<dir>` out of the review.
- `split` refuses an empty `--out`, `--base`, `--tiers` or `--path` value
  with exit 2. An empty `--out` used to write into the current directory,
  removing its chunk files.
- `split conflict` now reads marker lines at each file's `conflict-marker-size`.
  A file with another size no longer matches 7-character markers.

## 0.2.0

- With `diff.relative=true` in git config, a repo given as a subdirectory now
  reports changed files by their repo-root path (`pkg/app/a.ts`), not relative
  to that subdirectory (`a.ts`). Scope globs in `.scopes` that matched the old
  form need the repo-root form. The default config and repo-root runs are
  unchanged for changed files.
- In a repo given as a subdirectory, `--json` `apiChanges` and `newErrors` now
  use repo-root paths in every git config (`pkg/app/src/a.ts`, was `src/a.ts`),
  so they match the changed-file paths. Repo-root runs are unchanged.
- In `.scopes` globs, `**/` now matches zero or more directories, so
  `src/**/util.ts` matches `src/util.ts` and `src/a/util.ts`, not `src/my-util.ts`.
  Scopes written against the old behaviour report such files as CREEP; widen the
  glob (`src/**/*util.ts`) to keep them.
- In `.scopes` globs, `**` must be a whole path segment. A glob such as
  `src/a**/util.ts`, `a**` or `**a/b.ts` is refused: `check` exits 2 and names the
  glob and file. `start` still records the base and prints a `WARN`, so the
  refusal shows on the next `check`. Use `*` inside a name (`src/a*/util.ts`).
  `split --path` and the globs in a `--tiers` file follow the same rule: such a
  glob exits 2 and names the option or tiers file.
- `start` pins the snapshot's author and committer to `sarhad <sarhad@localhost>`,
  so a dirty tree gets the same base sha whatever `user.name` or `user.email` is
  set, and works with none set. A dirty tree's base sha changes once, on the first
  `sarhad start` under this version; the tree is the same, so the guard that refuses
  a re-baseline over pending edits still lets it through. `check` needs no change.
- Suppression comments (`// @ts-ignore`, `@ts-expect-error`, `@ts-nocheck`,
  `eslint-disable`; Python `type: ignore`, `noqa`, `pyright: ignore`) are no
  longer cosmetic. An edit that only adds one is `modified`, so it is CREEP out
  of scope (exit 1) and in scope adds a `new suppression` warning. `--json` rows
  gain `newSuppressions`. Ordinary comment edits stay cosmetic.
- `check` reads the scopes recorded by `start`, not the `.scopes` files in the
  working tree. `start` records them once per base: a re-run on the same base
  keeps the first record (and warns if `.scopes` changed since), unless that
  record was empty. A re-run while HEAD has not moved but the working tree has
  changes exits 2 and records nothing: run `sarhad check`, then commit or discard
  the changes, then `sarhad start` again. If the recorded base object is gone
  (pruned), that re-run also exits 2: commit or discard the changes, delete
  `<state>/base`, then `sarhad start` again. A re-run after a new commit
  re-baselines and records the `.scopes` files as they are then. A base recorded
  by an older sarhad has no scopes record, so `check` exits 2 until `sarhad start`
  runs again. A base recorded with a glued glob keeps that record on a re-run at
  the same HEAD: fix the glob, commit, then `sarhad start` again.
- A tsc crash or hang now exits 2 from `start` (it used to exit 0) and from
  `check` (which reported against an empty snapshot). The output format is unchanged.
- Dependency install scripts no longer run, via `.npmrc` `ignore-scripts=true`.
  A future dependency that needs one must remove that setting.
