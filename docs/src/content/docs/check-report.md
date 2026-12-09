---
title: Check report
description: Read the output of sarhad check, its exit codes, and what to do about a CREEP.
---

`sarhad check <repo> [--json]` reports what changed since `start`, entity by entity, and compares each change with the scopes.

## Exit codes

| Code | Meaning |
|---|---|
| 0 | Nothing flagged. |
| 1 | A CREEP, or new compiler errors (`check`). An ERROR (`scopes`). |
| 2 | Usage error, or sarhad could not run. |

A bare `sarhad` with no command is a usage error (exit 2), so a gate that runs it without one fails. `sarhad --help` lists the options, and `sarhad --version` prints the version.

## A sample report

This report comes from the acceptance fixture: three scopes and a scripted fake swarm.

```
src/app.ts
  ~ main               body +1/-1         CREEP (no scope claims it)
src/parse.ts
  ! Options            sig
      api: …ns { trim: boolean; … → …ns { trim: boolean; strict?: boolean; …
  + Options::strict    new
  ! parseHeader        sig
      api: …ng; value: string; }… → …ng; value: string; } | null…
  + helperX            new, unexported
tests/parse.test.ts
  ~ parsesEmpty        body +1/-1         CREEP (scope is append-only) suspect: tests
  + rejectsNoColon     new
cosmetic only, ignored: src/format.ts::pad
tsc: +3 errors  src/app.ts:5 TS2345, tests/parse.test.ts:5 TS18047, tests/parse.test.ts:10 TS18047  (57 ms)
WARN parseHeader sig changed; mentioned outside every scope in src/app.ts
WARN new tsc error outside every scope: src/app.ts:5 TS2345
result: 2 CREEP, 3 new errors
```

The report lists the CREEPs, the API changes, the cosmetic changes it ignored, the new compiler errors and the warnings. A CREEP is a change no agent's scope allows.

## Marks

| Mark | Meaning |
|---|---|
| `+` | added |
| `-` | deleted |
| `~` | body changed, with its line delta (`+3/-1`) |
| `!` | exported, and its signature or inferred API changed |
| `>` | renamed or moved |

Edits that change only whitespace, formatting or comments are listed as cosmetic and never flagged.

## Suppression comments

An added `// @ts-ignore`, `@ts-expect-error`, `@ts-nocheck` or `eslint-disable` is a modification: CREEP when out of scope, and always a `WARN new suppression in <file>::<entity>`, in scope too. The WARN does not change the exit code. In Python, the patterns are `type: ignore`, `noqa`, `pyright: ignore` and `pylint: disable`. The patterns live per language in `src/lang.ts`, so only TypeScript and Python files get the WARN. Other files are compared as one unit.

## What to do about a CREEP

- **Revert the edit**, if no agent should have made it.
- **Or widen the scope** in `.scopes/<agent>.yaml` to cover it, and run `sarhad check <repo>` again.

When a CREEP sits in a file that exactly one agent's scope matches, the report names that agent as `suspect`. It is a heuristic, not attribution: any agent could have made the edit.
