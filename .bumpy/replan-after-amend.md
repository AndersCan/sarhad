---
sarhad: patch
---

Breaking: `start --replan` now refuses pending edits after HEAD was amended, as it already did when HEAD moved forward. Commit or stash the edits, then run `start --replan` again. See BREAKING.md.
