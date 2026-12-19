# Changelog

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
