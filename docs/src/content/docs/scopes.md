---
title: Scopes
description: Write one scope file per agent so check knows what each agent may change.
---

Each agent gets one file, `.scopes/<agent>.yaml`. Everything not named in a scope is denied.

```yaml
src/parse.ts:
  edit: [parseHeader, Options]   # may modify these top-level entities (and their members)
  add: true                      # may add new entities
tests/parse.test.ts: append      # may add entities, may not change existing ones
src/new-feature/**: any          # anything goes
```

- Files an agent creates under an `add` or `any` scope belong to it.
- A rename needs the old and new name in `edit`. A move needs `edit` on the old file and `add` (or `append`) on the new one, both in the same agent's scope.
- Imports and other top-level statements are one `<top-level>` entity per file, allowed for any agent scoped to that file.
- A change two agents may make is flagged OVERLAP by `check`, after the fact.

## Globs

- `**/` matches zero or more directories, so `src/**/util.ts` matches `src/util.ts` and `src/a/util.ts`, not `src/my-util.ts`. Scopes written against the old behaviour now report such files as CREEP. Widen the glob (`src/**/*util.ts`) to keep them.
- `**` must be a whole path segment. `src/a**/util.ts` is refused (exit 2), since `**` glued to a name would also claim `src/abc/util.ts`. Use `src/a*/util.ts` instead.

## Catch overlaps before the swarm

`sarhad scopes` finds planning bugs before any agent runs. It expands each glob against `git ls-files`. Per file, it reports:

- **ERROR** when two agents' `edit` lists share a name, or an `any` scope overlaps another agent's scope.
- **WARN** when two agents may both `add` or `append` there, since their new names may collide, or when a glob matches no tracked file (a typo).

An exact path with no `*` or `?`, in a folder that holds tracked files, is a file still to be created and gets no WARN. One in a folder that does not exist is a WARN. `start` prints the same findings but does not fail.

```sh
sarhad scopes <repo>
```

With two agents both editing `src/greet.ts` by name:

```
ERROR src/greet.ts: alice and bob both edit greet
result: 1 ERROR, 0 WARN
```

The command exits 1 on an ERROR. Fix the scopes and run it again.
