<div align="center">

# sarhad

[![test](https://github.com/AndersCan/sarhad/actions/workflows/test.yml/badge.svg)](https://github.com/AndersCan/sarhad/actions/workflows/test.yml)
[![Docs](https://img.shields.io/badge/docs-github%20pages-blue)](https://anderscan.github.io/sarhad/)
[![Release](https://img.shields.io/github/v/release/AndersCan/sarhad?logo=github)](https://github.com/AndersCan/sarhad/releases/latest)
[![Node >=22.18](https://img.shields.io/badge/node-%3E%3D22.18-blue?logo=nodedotjs&logoColor=white)](https://nodejs.org)

sarhad helps run a swarm of coding agents in one shared git tree: it checks their scopes against each other, cuts work into chunks an agent can hold, and reports what changed and every change no scope allows.

**Docs**: [anderscan.github.io/sarhad](https://anderscan.github.io/sarhad/)

</div>

```
src/app.ts
  ~ main               body +1/-1         CREEP (no scope claims it)
src/parse.ts
  ! Options            sig                
      api: …ns { trim: boolean; … → …ns { trim: boolean; strict?: boolean; …
  + Options::strict    new                
  ! parseHeader        sig                
      api: …ng; value: string; }… → …ng; value: string; } | null…
  + helperX            new, unexported    
tests/parse.test.ts
  ~ parsesEmpty        body +1/-1         CREEP (scope is append-only) suspect: tests
  + rejectsNoColon     new                
cosmetic only, ignored: src/format.ts::pad
tsc: +3 errors  src/app.ts:5 TS2345, tests/parse.test.ts:5 TS18047, tests/parse.test.ts:10 TS18047  (66 ms)
WARN parseHeader sig changed; mentioned outside every scope in src/app.ts
WARN new tsc error outside every scope: src/app.ts:5 TS2345
result: 2 CREEP, 3 new errors
```

CREEP: a change no agent's scope allows.

## Install

Node 22.18 or later. Install the latest release as a global command:

```sh
npm install -g https://github.com/AndersCan/sarhad/releases/latest/download/sarhad.tgz
```

Run the same command again to update. The package is compiled JavaScript with its grammars inside, so it needs no build tools.

## Quick start

```sh
git add -A && git commit -m "skeleton with stubs"                                    # commit the stubs first: start records HEAD as the base
sarhad split implement . --match skeleton-notimplemented --max-tokens 300 --name cart --out ../plan  # cut the stubs into chunks, a scope per chunk
mkdir -p .scopes && cp ../plan/cart-*.yaml .scopes/                                        # copy the chunk scopes in
sarhad scopes .                                                                              # ERROR if two scopes collide
sarhad start .                                                                               # before the agents work: records the base, checks it once
# ... agents edit the tree and commit their work ...
sarhad check .                                                                               # after the edits: exit 1 on any CREEP, new compiler error, or scope ERROR on a file the base lacks
sarhad start --replan .                                                                      # when the plan changes: replace the recorded scopes; run it before the agents commit, which moves the base
sarhad split review . --max-tokens 300 --base main                                           # cut the commits on top of main into chunks for reviewers
sarhad split conflict . --max-tokens 400                                                     # cut each merge conflict block into a chunk
sarhad rebase main .                                                                         # after the agents' commits are rebased onto main
```

`sarhad <command> --help` lists one command's options. Exit code 1 means a CREEP, a new compiler error or a scope ERROR on a file the base lacks (`check`), or an ERROR (`scopes`). Exit code 2 means a usage error or a run that could not finish. A dot in a scope file name nests it: `a.b.yaml` must stay inside `a.yaml`. Text output is coloured at a terminal and plain in a pipe or with `NO_COLOR`; `check`, `scopes` and `split` take `--json`. `sarhad --help` lists every command.

[Getting started](https://anderscan.github.io/sarhad/getting-started/) walks through a five-minute run in any git repo, and [The swarm workflow](https://anderscan.github.io/sarhad/workflow/) follows one run of three coding agents step by step.

## Status

Prototype. [How it works](https://anderscan.github.io/sarhad/how-it-works/#limits) lists what is not done yet.

## Develop

`npm ci` installs the dependencies, `node src/cli.ts` runs the sources, `npm run typecheck` runs `tsc -p .`, and `npm test` runs the acceptance script and then the Node test runner. `npm run build` compiles to `dist/`. The docs site lives in `docs/`: `cd docs && npm ci && npm run dev` serves it locally.

Releasing: bump `version` in `package.json` in a pull request. When that change merges to `main`, the release workflow publishes `v<version>` with `sarhad.tgz` attached, after the typecheck and tests pass. A merge that does not change the version publishes nothing. The workflow runs from `main` only, and a release that exists without `sarhad.tgz` is rebuilt from its tag's commit.
