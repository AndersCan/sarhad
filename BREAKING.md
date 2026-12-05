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
