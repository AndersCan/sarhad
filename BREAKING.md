# Breaking changes

## Unreleased

- With `diff.relative=true` in git config, a repo given as a subdirectory now
  reports changed files by their repo-root path (`pkg/app/a.ts`), not relative
  to that subdirectory (`a.ts`). Scope globs in `.scopes` that matched the old
  form need the repo-root form. Other configs and repo-root runs are unchanged.
