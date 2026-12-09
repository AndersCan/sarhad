---
title: How it works
description: How sarhad finds entities, matches them across edits, and what it does not do yet.
---

- **Entities** come from tree-sitter (`web-tree-sitter`, WebAssembly grammars) and one definitions query per language in `queries/`. A language is an entry in `src/lang.ts` plus a `.scm` file: TypeScript/TSX, Python and Zig today.
- **Matching** is by qualified name (`Options::strict`). Leftover deletes and adds with the same token shape (name blanked) become renames, or moves across files. Equal token streams with different text mean the edit was cosmetic.
- **Plugins** add what syntax cannot see. Each one returns a public-API dump and a list of compiler errors for one checkout. The core diffs base against now. The TypeScript plugin runs TypeScript 7 once with declaration emit, which gives both. The `.d.ts` shows inferred types, so a body edit that turns `Header` into `Header | null` is an API change. `.d.ts.map` maps each declaration back to its source. Errors are matched by file, code and message, not by line, since edits shift lines.
- **Size**: each `--json` change row has `linesAdded` and `linesRemoved`, a line diff of the entity's text (all lines for an added or deleted one). When the changed middle of a very large entity passes 4 million line pairs, it counts as replaced whole. That is an upper bound, not an exact diff. sarhad enforces no budget. The field is there for whoever planned the task sizes.
- **Warnings**: new compiler errors in files outside every scope (evidence), and files outside every scope that mention a changed signature's name (a textual hint).

## Status

sarhad is a prototype. `npm test` runs the acceptance test and the CLI tests (`test/cli.test.ts`). The acceptance test uses a fixture repo, three scopes and a scripted fake swarm. It expects two CREEPs, the return type as an API change, the reformat ignored, and exit code 1.

## Not yet

- Python and Zig plugins (pyright `--outputjson`; `zig build test`). Their files get entity diffs and scope checks, but no API or error checks.
- `tsc -b` for project references, and `--incremental`.
- Timing on a real-size repo.
- Attributing creep to a specific agent. This needs a per-agent edit log. Until then, a CREEP in a file that exactly one agent's scope matches names that agent as `suspect`. It is a heuristic, not attribution. With zero or several agents scoped to the file, no suspect is named.
- The worktree fallback (base cache missing) links only the top-level `node_modules`.
