import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { parse } from "yaml";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { tmpdir } from "node:os";

const WORKFLOW = fileURLToPath(new URL("../.github/workflows/release.yml", import.meta.url));
const GUARD = "steps.v.outputs.skip != 'true'";

interface Step {
  id?: string;
  if?: string;
  run?: string;
}

interface FixtureOptions {
  release: boolean;
  assets: string;
  /** Version the pushed commit leaves in package.json; the commit before it has 0.1.0. */
  version?: string;
  /** Overrides github.event.before; "" stands in for a workflow_dispatch run. */
  before?: string;
}

interface RunStepOptions {
  env: Record<string, string>;
  cwd: string;
}

const workflow = parse(readFileSync(WORKFLOW, "utf8"));
const steps: Step[] = workflow.jobs.release.steps;
const checkIndex = steps.findIndex((step) => step.id === "v");
const publishStep = steps[steps.length - 1];

interface GitOptions {
  args: string[];
}

function git(cwd: string, options: GitOptions): string {
  const identity = { GIT_AUTHOR_NAME: "test", GIT_AUTHOR_EMAIL: "test@example.invalid", GIT_COMMITTER_NAME: "test", GIT_COMMITTER_EMAIL: "test@example.invalid" };
  const result = spawnSync("git", ["-c", "commit.gpgsign=false", ...options.args], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, ...identity },
  });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

function ghCalls(logFile: string): string {
  return existsSync(logFile) ? readFileSync(logFile, "utf8").trim() : "";
}

/**
 * A git repo whose first commit has package.json at 0.1.0 and whose second commit sets `version`
 * (default 0.2.0), so BEFORE is the first commit. A fake `gh` on PATH: `release view` succeeds only
 * when the fixture has a release and prints its assets; every call is logged to GH_LOG.
 */
function fixture(options: FixtureOptions) {
  const dir = mkdtempSync(join(tmpdir(), "sarhad-release-"));
  const bin = join(dir, "bin");
  mkdirSync(bin);
  git(dir, { args: ["init", "-q"] });
  writeFileSync(join(dir, "package.json"), JSON.stringify({ version: "0.1.0" }));
  git(dir, { args: ["add", "package.json"] });
  git(dir, { args: ["commit", "-q", "-m", "0.1.0"] });
  const previous = git(dir, { args: ["rev-parse", "HEAD"] });
  writeFileSync(join(dir, "package.json"), JSON.stringify({ version: options.version ?? "0.2.0" }));
  git(dir, { args: ["commit", "-q", "--allow-empty", "-am", "push"] });
  const ghScript = [
    "#!/bin/sh",
    'echo "$*" >> "$GH_LOG"',
    'if [ "$1 $2" = "release view" ]; then',
    '  [ "$FAKE_RELEASE" = 1 ] || exit 1',
    '  printf "%s\\n" "$FAKE_ASSETS"',
    "fi",
    "exit 0",
    "",
  ].join("\n");
  writeFileSync(join(bin, "gh"), ghScript);
  chmodSync(join(bin, "gh"), 0o755);
  const env = {
    ...process.env,
    PATH: `${bin}:${process.env.PATH}`,
    FAKE_RELEASE: options.release ? "1" : "0",
    FAKE_ASSETS: options.assets,
    GH_LOG: join(dir, "gh.log"),
    GITHUB_OUTPUT: join(dir, "out.txt"),
    GITHUB_SHA: "abc123",
    BEFORE: options.before ?? previous,
  };
  return { dir, env };
}

function runStep(step: Step, options: RunStepOptions) {
  const file = join(options.cwd, "step.sh");
  writeFileSync(file, step.run ?? "");
  return spawnSync("bash", [file], { cwd: options.cwd, env: options.env, encoding: "utf8" });
}

function readOutputs(outputFile: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const line of readFileSync(outputFile, "utf8").trim().split("\n")) {
    const [key, ...rest] = line.split("=");
    result[key] = rest.join("=");
  }
  return result;
}

test("every step after the version check is guarded by its skip output", () => {
  assert.ok(checkIndex > 0, "a step with id v follows checkout");
  for (const step of steps.slice(checkIndex + 1)) {
    const label = step.run ?? "(uses)";
    assert.equal(step.if, GUARD, `step ${label} must skip when the release has sarhad.tgz`);
  }
});

test("the workflow runs on pushes to main, not tags", () => {
  assert.deepEqual(workflow.on.push, { branches: ["main"] });
});

test("no release yet: the check says build and create", () => {
  const { dir, env } = fixture({ release: false, assets: "" });
  const result = runStep(steps[checkIndex], { env, cwd: dir });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(readOutputs(env.GITHUB_OUTPUT), { tag: "v0.2.0", exists: "false", skip: "false" });
});

test("release with sarhad.tgz attached is skipped", () => {
  const { dir, env } = fixture({ release: true, assets: "sarhad.tgz" });
  const result = runStep(steps[checkIndex], { env, cwd: dir });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(readOutputs(env.GITHUB_OUTPUT), { tag: "v0.2.0", exists: "true", skip: "true" });
});

test("release without sarhad.tgz is not skipped, so a run that died before the upload can finish", () => {
  const { dir, env } = fixture({ release: true, assets: "" });
  const result = runStep(steps[checkIndex], { env, cwd: dir });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(readOutputs(env.GITHUB_OUTPUT), { tag: "v0.2.0", exists: "true", skip: "false" });
});

test("a push that leaves the version as it was is skipped before any gh call", () => {
  const { dir, env } = fixture({ release: false, assets: "", version: "0.1.0" });
  const result = runStep(steps[checkIndex], { env, cwd: dir });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(readOutputs(env.GITHUB_OUTPUT), { tag: "v0.1.0", skip: "true" });
  assert.equal(ghCalls(env.GH_LOG), "");
});

test("without a previous commit (manual run) the version check falls back to gh", () => {
  const { dir, env } = fixture({ release: true, assets: "", version: "0.1.0", before: "" });
  const result = runStep(steps[checkIndex], { env, cwd: dir });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(readOutputs(env.GITHUB_OUTPUT), { tag: "v0.1.0", exists: "true", skip: "false" });
  assert.equal(ghCalls(env.GH_LOG), "release view v0.1.0 --json assets -q .assets[].name");
});

test("a previous commit missing from the checkout falls back to the gh check", () => {
  const unknownSha = "0123456789abcdef0123456789abcdef01234567";
  const { dir, env } = fixture({ release: true, assets: "", version: "0.1.0", before: unknownSha });
  const result = runStep(steps[checkIndex], { env, cwd: dir });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(readOutputs(env.GITHUB_OUTPUT), { tag: "v0.1.0", exists: "true", skip: "false" });
  assert.equal(ghCalls(env.GH_LOG), "release view v0.1.0 --json assets -q .assets[].name");
});

test("publish step creates a new release, or uploads into an existing one", () => {
  const cases = [
    { exists: "false", expected: "release create v0.2.0 sarhad.tgz --target abc123 --generate-notes" },
    { exists: "true", expected: "release upload v0.2.0 sarhad.tgz --clobber" },
  ];
  for (const testCase of cases) {
    const { dir, env } = fixture({ release: testCase.exists === "true", assets: "" });
    const result = runStep(publishStep, { env: { ...env, TAG: "v0.2.0", EXISTS: testCase.exists }, cwd: dir });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(readFileSync(env.GH_LOG, "utf8").trim(), testCase.expected);
  }
});
