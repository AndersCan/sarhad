import { cpSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { tmpdir } from "node:os";

const CLI = fileURLToPath(new URL("../cli.ts", import.meta.url));
const STUB = 'throw new Error("skeleton-notimplemented");';

interface RunOptions { cwd: string }

function sarhad(args: string[], options: RunOptions) {
  return spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", cwd: options.cwd, timeout: 60_000 });
}

function git(args: string[], options: RunOptions): void {
  const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
  spawnSync("git", args, { cwd: options.cwd, encoding: "utf8", timeout: 60_000, env });
}

function write(repo: string, files: Record<string, string>): void {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(repo, path, ".."), { recursive: true });
    writeFileSync(join(repo, path), text);
  }
}

/** A committed repo holding `files`, one commit. */
function committed(files: Record<string, string>): string {
  const repo = mkdtempSync(join(tmpdir(), "sarhad-fill-"));
  git(["init", "-q", "-b", "main"], { cwd: repo });
  write(repo, files);
  git(["add", "-A"], { cwd: repo });
  git(["commit", "-qm", "skeleton"], { cwd: repo });
  return repo;
}

const PLAN = `export interface Plan {
  steps: string[];
}

/** Builds the tree of a plan's steps. */
export function planTree(plan: Plan): string[] {
  ${STUB}
}
`;

const TWO_STUBS = `export interface Plan {
  steps: string[];
}

/** Builds the tree of a plan's steps. */
export function planTree(plan: Plan): string[] {
  ${STUB}
}

/** The leaves of a plan's tree. */
export function planLeaves(plan: Plan): string[] {
  ${STUB}
}
`;

const PLAN_TEST = `import assert from "node:assert/strict";
import { test } from "node:test";
import { planTree } from "./plan.ts";

test("planTree keeps the steps", () => {
  assert.deepEqual(planTree({ steps: ["a"] }), ["a"]);
});
`;

interface JsonChunk {
  id: number;
  file: string;
  scope: Record<string, string | { edit: string[]; add?: string[] }>;
  units: { file: string; entities: string[] }[];
}

interface SplitOptions { budget: string }

/** Splits the stubs with `options.budget`, then copies the scopes into `.scopes/`. */
function splitIntoScopes(repo: string, options: SplitOptions): JsonChunk[] {
  const out = mkdtempSync(join(tmpdir(), "sarhad-fill-out-"));
  const run = sarhad(["split", "implement", ".", "--match", "skeleton-notimplemented", "--max-tokens", options.budget, "--out", out, "--json"], { cwd: repo });
  assert.equal(run.status, 0, run.stderr);
  mkdirSync(join(repo, ".scopes"));
  for (const name of readdirSync(out).filter((file) => file.endsWith(".yaml"))) cpSync(join(out, name), join(repo, ".scopes", name));
  return JSON.parse(run.stdout).chunks;
}

test("split implement --match: a stub filled with a PlanTree helper and a new plan.test.ts checks clean", () => {
  const repo = committed({ "src/plan.ts": PLAN });
  const chunks = splitIntoScopes(repo, { budget: "300" });
  assert.deepEqual(chunks[0].scope["src/plan.ts"], { edit: ["planTree"], add: ["planTree*", "PlanTree*"] });
  assert.equal(chunks[0].scope["src/plan.test.ts"], "any");
  const scopes = sarhad(["scopes", "."], { cwd: repo });
  assert.equal(scopes.status, 0, scopes.stdout + scopes.stderr);
  assert.match(scopes.stdout, /^result: clean$/m);
  const start = sarhad(["start", "."], { cwd: repo });
  assert.equal(start.status, 0, start.stdout + start.stderr);
  write(repo, {
    "src/plan.ts": PLAN.replace(STUB, "return plan.steps.map((step) => step.trim());") + "\nexport interface PlanTreeOptions {\n  depth: number;\n}\n",
    "src/plan.test.ts": PLAN_TEST,
  });
  const check = sarhad(["check", "."], { cwd: repo });
  assert.equal(check.status, 0, check.stdout + check.stderr);
  assert.doesNotMatch(check.stdout, /CREEP/);
});

test("split implement --match: two chunks sharing src/plan.ts each write their own test file and check clean", () => {
  const repo = committed({ "src/plan.ts": TWO_STUBS });
  const chunks = splitIntoScopes(repo, { budget: "300" });
  const owners = chunks.filter((chunk) => chunk.scope["src/plan.ts"] !== undefined);
  assert.equal(owners.length, 2, "src/plan.ts is cut over two chunks");
  const tests = chunks.flatMap((chunk) => Object.entries(chunk.scope).flatMap(([file, rule]) => (rule === "any" ? [file] : [])));
  assert.deepEqual(tests.sort(), ["src/plan.plan-leaves.test.ts", "src/plan.test.ts"], "the later chunk's test file is named by its entity");
  const scopes = sarhad(["scopes", "."], { cwd: repo });
  assert.equal(scopes.status, 0, scopes.stdout + scopes.stderr);
  assert.match(scopes.stdout, /^result: clean$/m);
  const start = sarhad(["start", "."], { cwd: repo });
  assert.equal(start.status, 0, start.stdout + start.stderr);
  write(repo, {
    "src/plan.ts": TWO_STUBS.replace(STUB, "return plan.steps.map((step) => step.trim());").replace(STUB, "return [];"),
    "src/plan.test.ts": PLAN_TEST,
    "src/plan.plan-leaves.test.ts": `import assert from "node:assert/strict";
import { test } from "node:test";
import { planLeaves } from "./plan.ts";

test("planLeaves of no steps is empty", () => {
  assert.deepEqual(planLeaves({ steps: [] }), []);
});
`,
  });
  const check = sarhad(["check", "."], { cwd: repo });
  assert.equal(check.status, 0, check.stdout + check.stderr);
  assert.doesNotMatch(check.stdout, /CREEP/);
});

test("split implement --match: a new test in an existing test file is fine; changing an existing test in it is CREEP", () => {
  const repo = committed({ "src/plan.ts": PLAN, "src/plan.test.ts": PLAN_TEST });
  const chunks = splitIntoScopes(repo, { budget: "300" });
  assert.equal(chunks[0].scope["src/plan.test.ts"], "append");
  const scopes = sarhad(["scopes", "."], { cwd: repo });
  assert.equal(scopes.status, 0, scopes.stdout + scopes.stderr);
  assert.match(scopes.stdout, /^result: clean$/m);
  const start = sarhad(["start", "."], { cwd: repo });
  assert.equal(start.status, 0, start.stdout + start.stderr);
  const filled = PLAN.replace(STUB, "return plan.steps.map((step) => step.trim());");
  const added = PLAN_TEST + `
test("planTree of no steps is empty", () => {
  assert.deepEqual(planTree({ steps: [] }), []);
});
`;
  write(repo, { "src/plan.ts": filled, "src/plan.test.ts": added });
  const inside = sarhad(["check", "."], { cwd: repo });
  assert.equal(inside.status, 0, inside.stdout + inside.stderr);
  assert.doesNotMatch(inside.stdout, /CREEP/);
  const changed = PLAN_TEST.replace('assert.deepEqual(planTree({ steps: ["a"] }), ["a"]);', 'assert.deepEqual(planTree({ steps: ["a"] }), ["b"]);');
  write(repo, { "src/plan.ts": filled, "src/plan.test.ts": changed });
  const outside = sarhad(["check", "."], { cwd: repo });
  assert.equal(outside.status, 1, outside.stdout + outside.stderr);
  assert.match(outside.stdout, /CREEP/);
});
