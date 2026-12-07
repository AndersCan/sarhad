import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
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
}

interface RunStepOptions {
  env: Record<string, string>;
  cwd: string;
}

const workflow = parse(readFileSync(WORKFLOW, "utf8"));
const steps: Step[] = workflow.jobs.release.steps;
const checkIndex = steps.findIndex((step) => step.id === "v");
const publishStep = steps[steps.length - 1];

/**
 * A fake `gh` on PATH: `release view` succeeds only when the fixture has a release and prints its
 * assets; every call is logged to GH_LOG so the create or upload branch can be checked.
 */
function fixture(options: FixtureOptions) {
  const dir = mkdtempSync(join(tmpdir(), "sarhad-release-"));
  const bin = join(dir, "bin");
  mkdirSync(bin);
  writeFileSync(join(dir, "package.json"), JSON.stringify({ version: "0.2.0" }));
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
