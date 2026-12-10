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
  name?: string;
  id?: string;
  if?: string;
  env?: Record<string, string>;
  run?: string;
}

interface FixtureOptions {
  release: boolean;
  assets: string;
  /** Version the pushed commit leaves in package.json; the commit before it has 0.1.0. */
  version?: string;
  /** Overrides github.event.before; "" stands in for a workflow_dispatch run. */
  before?: string;
  /**
   * Creates the release tag v<version> on the previous commit or on the pushed one. "origin" puts it on
   * the previous commit in a bare origin only, so the checkout has no local tag.
   */
  tag?: "previous" | "head" | "origin";
  /** Makes every `release view` fail with this stderr text, as a gh outage does. */
  ghError?: string;
}

interface RunStepOptions {
  env: Record<string, string>;
  cwd: string;
}

const workflow = parse(readFileSync(WORKFLOW, "utf8"));
const steps: Step[] = workflow.jobs.release.steps;
const guardStep = steps[0];
const checkIndex = steps.findIndex((step) => step.id === "v");
const checkoutStep = steps[checkIndex + 1];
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
  const head = git(dir, { args: ["rev-parse", "HEAD"] });
  if (options.tag) {
    const version = options.version ?? "0.2.0";
    const tagName = `v${version}`;
    if (options.tag === "origin") {
      const origin = join(dir, "origin.git");
      mkdirSync(origin);
      git(origin, { args: ["init", "-q", "--bare"] });
      git(dir, { args: ["remote", "add", "origin", origin] });
      git(dir, { args: ["tag", tagName, previous] });
      git(dir, { args: ["push", "-q", "origin", tagName] });
      git(dir, { args: ["tag", "-d", tagName] });
    } else {
      git(dir, { args: ["tag", tagName, options.tag === "head" ? head : previous] });
    }
  }
  const ghScript = [
    "#!/bin/sh",
    'echo "$*" >> "$GH_LOG"',
    'if [ "$1 $2" = "release view" ]; then',
    '  [ -z "$FAKE_GH_ERROR" ] || { echo "$FAKE_GH_ERROR" >&2; exit 1; }',
    '  [ "$FAKE_RELEASE" = 1 ] || { echo "release not found" >&2; exit 1; }',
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
    FAKE_GH_ERROR: options.ghError ?? "",
    GH_LOG: join(dir, "gh.log"),
    GITHUB_OUTPUT: join(dir, "out.txt"),
    GITHUB_SHA: "abc123",
    BEFORE: options.before ?? previous,
  };
  return { dir, env, previous, head };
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

function output(result: ReturnType<typeof runStep>): string {
  return `${result.stdout}${result.stderr}`;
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

test("the first step refuses any ref but main", () => {
  assert.equal(guardStep.name, "Refuse refs other than main");
  assert.equal(guardStep.if, undefined);
  const { dir, env } = fixture({ release: false, assets: "" });
  const refused = runStep(guardStep, { env: { ...env, REF: "refs/heads/x" }, cwd: dir });
  assert.equal(refused.status, 1);
  assert.match(output(refused), /releases publish from main only/);
  const allowed = runStep(guardStep, { env: { ...env, REF: "refs/heads/main" }, cwd: dir });
  assert.equal(allowed.status, 0, allowed.stderr);
});

test("the checkout after the version check builds the ref the check chose", () => {
  assert.equal(checkoutStep.env?.REF, "${{ steps.v.outputs.ref }}");
  const { dir, env, previous } = fixture({ release: true, assets: "", tag: "previous" });
  const check = runStep(steps[checkIndex], { env, cwd: dir });
  assert.equal(check.status, 0, check.stderr);
  const outputs = readOutputs(env.GITHUB_OUTPUT);
  const result = runStep(checkoutStep, { env: { ...env, REF: outputs.ref }, cwd: dir });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(git(dir, { args: ["rev-parse", "HEAD"] }), previous);
});

test("no release yet: the check says build and create from the pushed commit", () => {
  const { dir, env } = fixture({ release: false, assets: "" });
  const result = runStep(steps[checkIndex], { env, cwd: dir });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(readOutputs(env.GITHUB_OUTPUT), { tag: "v0.2.0", exists: "false", skip: "false", ref: "abc123" });
});

test("release with sarhad.tgz attached is skipped", () => {
  const { dir, env } = fixture({ release: true, assets: "sarhad.tgz" });
  const result = runStep(steps[checkIndex], { env, cwd: dir });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(readOutputs(env.GITHUB_OUTPUT), { tag: "v0.2.0", exists: "true", skip: "true" });
});

test("release without sarhad.tgz is rebuilt from its tag's commit, not the pushed one (sarhad#108)", () => {
  const { dir, env, previous, head } = fixture({ release: true, assets: "", tag: "previous" });
  const result = runStep(steps[checkIndex], { env, cwd: dir });
  assert.equal(result.status, 0, result.stderr);
  const outputs = readOutputs(env.GITHUB_OUTPUT);
  assert.deepEqual(outputs, { tag: "v0.2.0", exists: "true", skip: "false", ref: previous });
  assert.notEqual(outputs.ref, head);
});

test("a docs push that leaves the version unchanged still mends a release without sarhad.tgz (sarhad#125)", () => {
  const { dir, env, previous } = fixture({ release: true, assets: "", version: "0.1.0", tag: "previous" });
  const result = runStep(steps[checkIndex], { env, cwd: dir });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(readOutputs(env.GITHUB_OUTPUT), { tag: "v0.1.0", exists: "true", skip: "false", ref: previous });
});

test("a push that leaves the version as it was, with no release, is skipped after one gh call", () => {
  const { dir, env } = fixture({ release: false, assets: "", version: "0.1.0" });
  const result = runStep(steps[checkIndex], { env, cwd: dir });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(readOutputs(env.GITHUB_OUTPUT), { tag: "v0.1.0", exists: "false", skip: "true" });
  assert.equal(ghCalls(env.GH_LOG), "release view v0.1.0 --json assets -q .assets[].name");
});

test("a gh outage while reading the release fails the run instead of skipping it", () => {
  const { dir, env } = fixture({ release: false, assets: "", version: "0.1.0", ghError: "HTTP 502: Bad Gateway" });
  const result = runStep(steps[checkIndex], { env, cwd: dir });
  assert.equal(result.status, 1);
  assert.match(output(result), /::error::gh could not read release v0\.1\.0: HTTP 502/);
});

test("a gh that cannot run fails the run instead of reading as no release (sarhad#132)", () => {
  const { dir, env } = fixture({ release: false, assets: "", version: "0.1.0", ghError: "step.sh: line 8: gh: command not found" });
  const result = runStep(steps[checkIndex], { env, cwd: dir });
  assert.equal(result.status, 1);
  assert.match(output(result), /::error::gh could not read release v0\.1\.0: .*command not found/);
});

test("a release whose tag exists only on origin is rebuilt from that tag's commit", () => {
  const { dir, env, previous, head } = fixture({ release: true, assets: "", tag: "origin" });
  assert.equal(git(dir, { args: ["tag", "--list", "v0.2.0"] }), "");
  const result = runStep(steps[checkIndex], { env, cwd: dir });
  assert.equal(result.status, 0, result.stderr);
  const outputs = readOutputs(env.GITHUB_OUTPUT);
  assert.deepEqual(outputs, { tag: "v0.2.0", exists: "true", skip: "false", ref: previous });
  assert.notEqual(outputs.ref, head);
});

test("a release without sarhad.tgz and no tag fails with the reason", () => {
  const { dir, env } = fixture({ release: true, assets: "" });
  const result = runStep(steps[checkIndex], { env, cwd: dir });
  assert.equal(result.status, 1);
  assert.match(output(result), /::error::release v0\.2\.0 has no tag to build from/);
});

test("without a previous commit (manual run) the version check falls back to gh", () => {
  const { dir, env, previous } = fixture({ release: true, assets: "", version: "0.1.0", before: "", tag: "previous" });
  const result = runStep(steps[checkIndex], { env, cwd: dir });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(readOutputs(env.GITHUB_OUTPUT), { tag: "v0.1.0", exists: "true", skip: "false", ref: previous });
  assert.equal(ghCalls(env.GH_LOG), "release view v0.1.0 --json assets -q .assets[].name");
});

test("a previous commit missing from the checkout falls back to the gh check", () => {
  const unknownSha = "0123456789abcdef0123456789abcdef01234567";
  const { dir, env, previous } = fixture({ release: true, assets: "", version: "0.1.0", before: unknownSha, tag: "previous" });
  const result = runStep(steps[checkIndex], { env, cwd: dir });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(readOutputs(env.GITHUB_OUTPUT), { tag: "v0.1.0", exists: "true", skip: "false", ref: previous });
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
