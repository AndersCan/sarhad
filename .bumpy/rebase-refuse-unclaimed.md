---
sarhad: minor
---

`rebase HEAD` now refuses to absorb the branch's own commits that touch paths no scope claims; only `rebase HEAD` (onto = current commit) checks them, and it names the paths and moves nothing, so claim them in a scope and rerun.
