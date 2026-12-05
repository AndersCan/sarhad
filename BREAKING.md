# Breaking changes

## Unreleased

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
- `check` reads the scopes recorded by `start`, not the `.scopes` files in the
  working tree. `start` records them once per base: a re-run on the same base
  keeps the first record, while a re-run after the tree changed records the
  `.scopes` files as they are then. A base recorded by an older sarhad has no
  scopes record, so `check` exits 2 until `sarhad start` runs again.
