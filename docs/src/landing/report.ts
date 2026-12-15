/**
 * Turns the recorded demo run (demo.json) into what the landing page draws:
 * each changed file, the agent whose scope names it, and its changed entities.
 */

export interface Demo {
  scopes: Record<string, string>
  scopesOut: string
  startOut: string
  report: string
  exit: number
}

export interface Entity {
  mark: string
  name: string
  creep: boolean
}

export interface ChangedFile {
  file: string
  agent: string | undefined
  entities: Entity[]
}

const ENTITY_LINE = /^ {2}([~+!-]) +(\S+)/

/** The agent whose scope file names `file` as a key; the demo's keys are plain paths, not globs. */
function ownerOf(file: string, scopes: Record<string, string>): string | undefined {
  const owners = Object.entries(scopes).filter(([, yaml]) => yaml.split("\n").includes(`${file}:`))
  return owners[0]?.[0]
}

export function changedFiles(demo: Demo): ChangedFile[] {
  const files: ChangedFile[] = []
  for (const line of demo.report.split("\n")) {
    const entity = ENTITY_LINE.exec(line)
    const current = files.at(-1)
    if (entity && current) {
      current.entities.push({ mark: entity[1] ?? "", name: entity[2] ?? "", creep: line.includes("CREEP") })
    } else if (/^\S+\.\w+$/.test(line)) {
      files.push({ file: line, agent: ownerOf(line, demo.scopes), entities: [] })
    }
  }
  return files
}

/** How the terminal colours one report line. */
export function lineKind(line: string): "file" | "creep" | "entity" | "result" | "plain" {
  if (line.includes("CREEP (")) return "creep"
  if (ENTITY_LINE.test(line)) return "entity"
  if (line.startsWith("result:")) return "result"
  if (/^\S+\.\w+$/.test(line)) return "file"
  return "plain"
}
