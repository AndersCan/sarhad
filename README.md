<div align="center">

# sarhad

[![test](https://github.com/AndersCan/sarhad/actions/workflows/test.yml/badge.svg)](https://github.com/AndersCan/sarhad/actions/workflows/test.yml)
[![Docs](https://img.shields.io/badge/docs-github%20pages-blue)](https://anderscan.github.io/sarhad/)
[![Release](https://img.shields.io/github/v/release/AndersCan/sarhad?logo=github)](https://github.com/AndersCan/sarhad/releases/latest)
[![Node >=22.18](https://img.shields.io/badge/node-%3E%3D22.18-blue?logo=nodedotjs&logoColor=white)](https://nodejs.org)
[![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org)

sarhad is a change report for after parallel coding agents have worked in one shared working tree. It lists what changed, entity by entity, and flags every change no agent was scoped to make. No LLM and no hook on each edit: it runs once before the agents and once after.

**Docs**: [anderscan.github.io/sarhad](https://anderscan.github.io/sarhad/)

**[Get started ->](https://anderscan.github.io/sarhad/getting-started/)** · for coding agents: [llms.txt](https://anderscan.github.io/sarhad/llms.txt)

</div>

After a run, `sarhad check` prints one line per changed entity (a function, class, type or variable), then the result:

```
src/app.ts
  ~ main               body +2/-1         CREEP (no scope claims it)
src/parse.ts
  ! Options            sig                
      api: …ns { depth: number; … → …ns { depth: number; strict?: boolean; …
  + Options::strict    new                
  ~ parseHeader        body +1/-1         
tsc: +0 errors  (60 ms)
result: 1 CREEP, 0 new errors
```

## Use

Node 22.18 or later. Install the latest release as a global command:

```sh
npm install -g https://github.com/AndersCan/sarhad/releases/latest/download/sarhad.tgz
```

Run the same command again to update. The package is compiled JavaScript with its
grammars inside, so it needs no build tools. In a checkout, `npm ci` and then
`node src/cli.ts` runs the TypeScript sources directly.

```sh
sarhad scopes [<repo>] [--json]     # after writing .scopes: exit 1 if two agents' scopes collide
sarhad start [<repo>]               # before the swarm: records the base, checks it once
# ... agents work ...
sarhad check [<repo>] [--json]      # after: report; exit 1 on any CREEP or new compiler error
sarhad rebase <onto> [<repo>]       # after a git rebase onto <onto>: move the base there
sarhad split <mode> [<repo>] --max-tokens <n>   # cut a review, conflicts, an implementation or call sites into chunks
```

Exit code 1 means a CREEP or a new compiler error (`check`) or an ERROR (`scopes`); OVERLAP
and WARN lines do not change it. Exit code 2 means a usage error or a run that could not finish.
A bare `sarhad` with no command is a usage error, so a gate that runs it without one fails. `sarhad --help` lists the options; `sarhad --version` prints the version.

- [Scopes](https://anderscan.github.io/sarhad/scopes/): the `.scopes/<agent>.yaml` format, glob rules and what `sarhad scopes` refuses.
- [The report](https://anderscan.github.io/sarhad/report/): the marks, CREEP and OVERLAP, warnings, cosmetic edits and the `--json` rows.
- [Rebase](https://anderscan.github.io/sarhad/rebase/): moving the recorded base when the branch moves onto a newer upstream mid-swarm.
- [Split](https://anderscan.github.io/sarhad/split/): chunking a review, conflicts, an implementation or a symbol's call sites for agents.
- [How it works](https://anderscan.github.io/sarhad/how-it-works/): tree-sitter entities, matching, the compiler plugins and what is not done yet.

## Development

`npm ci` installs the dependencies, `node src/cli.ts` runs the sources, `npm run typecheck` runs `tsc -p .`, and `npm test` runs the acceptance script and then the Node test runner on the `*.test.ts` files under `src/` and `test/`. `npm run build` compiles to `dist/` and copies the grammars.

The docs site lives in `docs/`: `cd docs && npm ci && npm run dev` serves it locally. `.github/workflows/docs.yml` publishes it to GitHub Pages on every push to main.

## Releasing

Bump `version` in `package.json` in a pull request. When that change merges to `main`,
the release workflow publishes `v<version>` with `sarhad.tgz` attached, after the typecheck
and tests pass. A merge that does not change the version publishes nothing.

## Project structure

```
src/            the CLI (cli.ts) and its modules
  split/        the split command: review, conflict, implement chunks
  callers/      the split callers mode: call sites of one symbol
  plugins/      compiler plugins (TypeScript) for the API and error diff
queries/        tree-sitter definition queries, one .scm per language
test/           acceptance script, fixture and CLI/split tests
scripts/        build helper that copies the tree-sitter grammars
docs/           the docs site (Astro Starlight)
BREAKING.md     breaking changes, by version
```
