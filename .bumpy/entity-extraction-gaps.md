---
sarhad: patch
---

check no longer stops with an error on an empty source file. It reports a Python statement moved out of its block and an edit beside an escape in a Python string, which it took for formatting, and no longer reports an edit of `b` in `export const a = 1, b = 2;` as a top-level statement change too. Conflict markers longer than seven characters are ignored like the usual ones.
