# Roadmap

## Status

**Finish, then done and maintained.** What is left: one bug, docs that still tell people to write scope files by hand, two features, and a release.

## Vision

When many coding agents share one git tree, sarhad says, without an LLM, who may change what, what changed, and which edits nobody allowed. It never reports clean after a stray edit and never raises a false alarm, so scripts can act on its exit code alone. Then it is finished.

## Now

1. **The last known bug is closed (S).** On a branch at or behind main, `sarhad check` flags main's changes as strays without suggesting the fix, `sarhad rebase main`.
   *Done when:* [#456](https://github.com/AndersCan/sarhad/issues/456) is closed with a regression test.
2. **The docs never tell a person to write scope files by hand (S).** The agent that plans the work writes them, or `sarhad split` does.
   *Done when:* the landing page, "What sarhad is" and "Getting started" (including its "Scope the agents" step) say so, and no page tells a person to write them. Examples of the format stay.

## Next

3. **Sarhad shows what a package gained or lost for its users, and marks guesses as guesses (M).** Today it looks at exports file by file, not at what a package's entry points offer, and nothing marks a warning that comes from a text search only.
   *Done when:* on [honojs/hono#4599](https://github.com/honojs/hono/pull/4599), comparing [its base `ef2a4b8` with `35e58ff`](https://github.com/honojs/hono/compare/ef2a4b8d77711c9308a6ddca9e35d4ff321f97fe...35e58ffe0289fe0881c26231ac02f6893593dadf), `check` reports that `hono/ssg` lost `defaultPlugin` (the pull request's next commit restored it), and every hit found only by text search says so, in text and `--json`.
4. **A lead splits one feature among many orchestrators, each leading a few agents, any number of levels deep (M).** Today a split gives one level of agents, so a feature too large for one lead cannot be divided among leads that each run a few agents. Without a line per orchestrator, a lead cannot tell which part a stray edit came from.
   *Done when:* `split implement --fanout` writes the nested scopes and briefs, `check` shows a line per orchestrator, and [the swarm workflow](/sarhad/workflow/) describes a run.
5. **The installed version does what the docs say (S).** The docs site follows `main`, while npm still has 0.10.0, without the fixes made since. The release changes some exit codes, which can break scripts: see [BREAKING.md](../BREAKING.md).
   *Done when:* a release holding items 1 to 4 is on npm, and "Getting started" works as written with it.
6. **Sarhad is marked done and maintained (S).**
   *Done when:* items 1 to 5 are closed, and the README's status says done and maintained instead of "Prototype".

## Later

Nothing. After this list closes, sarhad gets bug and security fixes only, until the maintainer reopens it.

## Not doing

- Counting alarms, or requiring a set number of trial runs before calling sarhad finished. A wrong alarm is filed as a bug.
- A wizard for writing scopes.
- Checking across separate branches: past work shows no need.
- A per-agent check: it could say clean while that agent's stray edit sits elsewhere. The lines per orchestrator sit beside the whole-tree verdict and never replace it.
- Blocking edits live, locks, or launching agents: sarhad only judges the result.
- More languages, until one of the maintainer's projects needs one.
- An LLM judge: the value is a repeatable answer.
- Dashboards, editor plugins, more modes or flags: bloat.
