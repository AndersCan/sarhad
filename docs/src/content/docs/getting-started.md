---
title: Getting started
description: Install sarhad and run the five-minute path in any git repo.
---

This path takes five minutes in any git repo. In place of agents, you edit one file by hand.

## Install

Node 22.18 or later is required. Check with `node -v`, then install the latest release as a global command:

```sh
npm install -g https://github.com/AndersCan/sarhad/releases/latest/download/sarhad.tgz
```

Run the same command again to update.

## The five-minute path

1. **Write one scope per agent.** Create `.scopes/<agent>.yaml` in the repo. Each file says what that agent may edit. See [Scopes](/sarhad/scopes/).

   ```yaml
   src/greet.ts:
     edit: [greet]
   ```

2. **Check the scopes before any agent runs.**

   ```sh
   sarhad scopes <repo>
   ```

   ```
   result: clean
   ```

3. **Record the base.** Run this before the swarm starts.

   ```sh
   sarhad start <repo>
   ```

   ```
   base 09ac40b842b2 recorded for <repo>; run 'sarhad check <repo>' after the agents' edits
   ```

4. **Let the agents work.** For this path, edit `src/greet.ts` by hand, and add a new file `src/extra.ts`, which no scope covers.

5. **Check what changed.**

   ```sh
   sarhad check <repo>
   ```

   ```
   src/extra.ts
     + helper             new                CREEP (no scope claims it)
   src/greet.ts
     ~ greet              body +1/-1         
   result: 1 CREEP, 0 new errors
   ```

   The exit code is 1 because of the CREEP. [Check report](/sarhad/check-report/) explains each mark and what to do about it.

## If `start` exits 2

`start` refuses when the tree has uncommitted edits to files no scope covers, since they would be folded into the base unchecked:

```
uncommitted edits outside every scope: src/other.ts; commit or discard them, or add them to a scope, then run 'sarhad start <repo>' again
```

Commit or discard those edits, or add the files to a scope, then run `start` again. With no scopes written, or only in-scope edits pending, `start` runs as before.
