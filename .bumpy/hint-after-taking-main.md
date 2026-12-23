---
sarhad: patch
---

check again hints `sarhad rebase main` when the branch holds only main's commits, as after `git reset --hard main` or a fast-forward merge; it still stays quiet when main was fast-forwarded to the branch
