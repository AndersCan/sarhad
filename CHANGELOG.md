# Changelog


## 0.10.0
<sub>2026-12-19</sub>

- *(minor)*
  `rebase HEAD` now refuses to absorb the branch's own commits that touch paths no scope claims; only `rebase HEAD` (onto = current commit) checks them, and it names the paths and moves nothing, so claim them in a scope and rerun.
- *(patch)* The signature warning is kept when a class implements a changed interface that gained an optional member.
- *(patch)* A rival wildcard glob that overlaps a child's add prefix is now reported instead of being missed.
- *(patch)* `check` no longer suggests a ref that already contains the branch's commits after a fast-forward merge into main.
- *(patch)*
  Breaking: `start --replan` now refuses pending edits after HEAD was amended, as it already did when HEAD moved forward. Commit or stash the edits, then run `start --replan` again. See BREAKING.md.
- *(patch)* Conflict marker lines no longer confuse the search for top-level statements.
- *(patch)*
  `start --keep-base` now accepts a scope file that is only renamed (for example `.yaml` to `.yml`) instead of refusing it as removed.
- *(patch)*
  A cyclic or too deeply nested YAML `<<` merge in a scope file is refused with a clear message instead of "Maximum call stack size exceeded".
- *(patch)*
  `sarhad check` now names two scope files for one agent (such as `a.yaml` and `a.yml`) instead of advising `sarhad start --replan`, which refuses them.
- *(patch)* rebase HEAD checks commits merged in from another branch, and treats a rename's old path as CREEP too.

## 0.9.1
<sub>2026-12-19</sub>

- *(patch)* A {@link} in a plain // or /* */ comment no longer counts as a use of the imported name
- *(patch)* A scope's add: yes, no, on or off (a plain word) is refused as a boolean, not read as an exact name.
- *(patch)* A plain start accepts a scope file rename with unchanged text instead of refusing it as removed
- *(patch)* Keep mention line numbers and plain file names in signature warnings when color.grep is always
- *(patch)* check no longer names a renamed scope file as changed, and warns when a scope file is deleted while others remain
- *(patch)* A {@link} to a same-file declaration in a unit's doc comment now brings that declaration in as context
- *(patch)* check and start --replan no longer hint a scope file when both x.yaml and x.yml exist for one agent
- *(patch)* Quote the repo path in the refusal line so a path with spaces can be pasted as is
- *(patch)* start now warns when an amended or rebased base drops changes check reported as CREEP
- *(patch)* Refuse a !!null field reached through a YAML 1.1 merge key, as a direct one is
