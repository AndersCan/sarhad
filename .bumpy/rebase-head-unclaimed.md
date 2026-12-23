---
sarhad: patch
---

Breaking: `rebase HEAD` refuses more of the branch's own commits that no scope claims: with no scope recorded at all, under a scope that grants nothing, and for an edit made by hand inside a merge commit. It used to move the base over them. A failing post-checkout hook no longer stops `rebase`. See BREAKING.md. `check` and `rebase` name a damaged scopes.json and the way out, not a JSON parse error.
