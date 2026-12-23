---
sarhad: patch
---

check now shows changes it missed: other bytes in a file that is not UTF-8, a changed executable bit, a file replaced by a symlink with the same text, functions put in another order, a git-ignored file that was force-added, and a bumped submodule set to `ignore = all`. With `core.autocrlf=true` it no longer reports an untouched multi-line string as an edit, and `core.safecrlf=true` no longer stops it. `split review` no longer runs a `diff.<driver>.textconv` command, which could hide a change.
