<div align="center">

# sarhad

[![test](https://github.com/AndersCan/sarhad/actions/workflows/test.yml/badge.svg)](https://github.com/AndersCan/sarhad/actions/workflows/test.yml)
[![Docs](https://img.shields.io/badge/docs-github%20pages-blue)](https://anderscan.github.io/sarhad/)
[![Release](https://img.shields.io/github/v/release/AndersCan/sarhad?logo=github)](https://github.com/AndersCan/sarhad/releases/latest)
[![Node >=22.18](https://img.shields.io/badge/node-%3E%3D22.18-blue?logo=nodedotjs&logoColor=white)](https://nodejs.org)

sarhad reports what a swarm of coding agents changed in one shared working tree, and flags every change no agent was scoped to make.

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
sarhad scopes [<repo>] [--json]     # after writing .scopes/<agent>.yaml: exit 1 if two agents' scopes collide
sarhad start [<repo>]               # before the swarm: records the base, checks it once
# ... agents work ...
sarhad check [<repo>] [--json]      # after: report; exit 1 on any CREEP or new compiler error
sarhad rebase <onto> [<repo>]       # after a git rebase onto <onto>: move the base there
sarhad split <mode> [<repo>] --max-tokens <n>   # cut a review, conflicts, an implementation or call sites into chunks
```

Exit code 1 means a CREEP or a new compiler error (`check`) or an ERROR (`scopes`). Exit code 2 means a usage error or a run that could not finish. `sarhad --help` lists the options.

[Getting started](https://anderscan.github.io/sarhad/getting-started/) walks through a five-minute run in any git repo.

## Status

Prototype. [How it works](https://anderscan.github.io/sarhad/how-it-works/#limits) lists what is not done yet.

## Develop

`npm ci` installs the dependencies, `node src/cli.ts` runs the sources, `npm run typecheck` runs `tsc -p .`, and `npm test` runs the acceptance script and then the Node test runner. `npm run build` compiles to `dist/`. The docs site lives in `docs/`: `cd docs && npm ci && npm run dev` serves it locally.

Releasing: bump `version` in `package.json` in a pull request. When that change merges to `main`, the release workflow publishes `v<version>` with `sarhad.tgz` attached, after the typecheck and tests pass. A merge that does not change the version publishes nothing. The workflow runs from `main` only, and a release that exists without `sarhad.tgz` is rebuilt from its tag's commit.
