---
sarhad: minor
---

`rebase` now refuses to absorb branch commits that touch paths no scope claims. It names the paths and moves nothing; claim them in a scope and rerun.
