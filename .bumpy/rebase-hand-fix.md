---
sarhad: minor
---

`rebase` now refuses to absorb branch commits that touch paths no scope claims, unless they are named with the new `--hand-fix <path>` flag for planner edits.
