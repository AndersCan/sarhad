---
sarhad: patch
---

A scope file's plain `add: yes` (or no, on, off) is refused also when the rule is written through an alias, merged in with `<<`, or read under a `%YAML 1.1` directive, where it was taken as `add: true`. A scope or tier policy file that nests too deeply says so, and only a cyclic `<<` merge is named as one.
