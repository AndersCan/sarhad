---
title: Rebase
description: Move the recorded base onto a newer upstream during a swarm with sarhad rebase.
---

When the branch moves onto a newer upstream mid-swarm (`git rebase main`), the base `start` recorded is behind it. `check` would then report every upstream commit as the agents' work.

```sh
sarhad rebase <onto> <repo>
```

`sarhad rebase main` moves the base onto `main`. It compiles the base from a checkout of that commit and keeps the scopes `start` recorded. Running `start` again instead would take the agents' own commits as the base and report clean.

The command refuses (exit 2) in two cases:

- `<onto>` does not hold the old base, or HEAD is not on `<onto>`. The base only moves forward onto a commit the branch really sits on.
- `start` took the base with uncommitted edits, which no rebase carries. Run [`check`](/sarhad/check-report/) before rebasing in that case.
