# Breaking changes

## Scope glob `**/` matches zero or more directories

`.scopes` globs now treat `**/` as zero or more directories and `**` as anything.
`src/**/util.ts` matches `src/util.ts` and `src/deep/util.ts`, but no longer `src/my-util.ts`.
Before, the glob also matched `src/my-util.ts`, so a file that was out of scope passed.
After this change such a file is reported as CREEP. Check the globs in `.scopes/*.yaml`
that relied on the old matching.
