import { strict as assert } from "node:assert"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import { changedFiles, type Demo, lineKind } from "./report.ts"

const demo: Demo = JSON.parse(readFileSync(new URL("demo.json", import.meta.url), "utf8"))

test("the recorded run flags main in src/app.ts as the only CREEP", () => {
  const creeps: string[] = []
  for (const changed of changedFiles(demo)) {
    for (const entity of changed.entities) {
      if (entity.creep) creeps.push(`${changed.file}::${entity.name}`)
    }
  }
  assert.deepEqual(creeps, ["src/app.ts::main"])
  assert.equal(demo.exit, 1)
})

test("each changed file is drawn under the agent whose scope names it", () => {
  const owners = Object.fromEntries(changedFiles(demo).map((changed) => [changed.file, changed.agent ?? "none"]))
  assert.deepEqual(owners, { "src/app.ts": "none", "src/checkout.ts": "checkout", "src/price.ts": "pricing", "src/search.ts": "search" })
})

test("a new entity keeps its + mark", () => {
  const price = changedFiles(demo).find((changed) => changed.file === "src/price.ts")
  assert.deepEqual(price?.entities.map((entity) => `${entity.mark}${entity.name}`), ["~total", "+applyDiscount"])
})

test("lines are coloured by what they report", () => {
  assert.deepEqual(
    ["src/app.ts", "  ~ main     body +1/-1    CREEP (no scope claims it)", "  ~ total   body +2/-1", "result: 1 CREEP, 0 new errors", "tsc: +0 errors"].map((line) => lineKind(line)),
    ["file", "creep", "entity", "result", "plain"],
  )
})
