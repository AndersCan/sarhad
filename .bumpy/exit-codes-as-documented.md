---
sarhad: patch
---

Breaking: `check` exits 1 on a scope ERROR on a file added since the base, and `start` exits 2 when edits are pending and a scope file was only renamed. Both exited 0, against the docs. See BREAKING.md.
