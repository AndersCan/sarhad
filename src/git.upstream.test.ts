/**
 * Unit tests for upstreamOf with a fake git run. Table keys are args.join(" ");
 * an absent key throws, like failing git. Keys are the git calls the implementation must make.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { type GitRun, upstreamOf } from "./git.ts";

/** Builds a fake GitRun answering from table; a key not in table throws like a failing git. */
function fakeRun(table: Record<string, string>): { run: GitRun; calls: string[] } {
  const calls: string[] = [];
  const run: GitRun = (repo, args) => {
    const key = args.join(" ");
    calls.push(key);
    assert.equal(repo, "/r");
    if (!(key in table)) throw new Error(`git ${key}: exit 128`);
    return table[key];
  };
  return { run, calls };
}

test("base strictly behind merge-base with main at M: ref main, onto main, count 2", () => {
  const { run } = fakeRun({
    "symbolic-ref --short -q HEAD": "feat",
    "rev-parse --verify -q main^{commit}": "M",
    "merge-base HEAD main": "M",
    "merge-base --is-ancestor B M": "",
    "rev-list --count B..M": "2",
  });
  assert.deepEqual(upstreamOf("/r", { base: "B", run }), { ref: "main", onto: "main", count: 2 });
});

test("base strictly behind merge-base, main moved past M: onto is the merge-base sha", () => {
  const { run } = fakeRun({
    "symbolic-ref --short -q HEAD": "feat",
    "rev-parse --verify -q main^{commit}": "X",
    "merge-base HEAD main": "M",
    "merge-base --is-ancestor B M": "",
    "rev-list --count B..M": "2",
  });
  assert.deepEqual(upstreamOf("/r", { base: "B", run }), { ref: "main", onto: "M", count: 2 });
});

test("merge-base equals base: no candidate qualifies, undefined", () => {
  const { run } = fakeRun({
    "symbolic-ref --short -q HEAD": "feat",
    "rev-parse --verify -q main^{commit}": "B",
    "merge-base HEAD main": "B",
  });
  assert.equal(upstreamOf("/r", { base: "B", run }), undefined);
});

test("upstream origin/feat whose branch name is own feat is skipped; falls through to origin/HEAD", () => {
  const { run, calls } = fakeRun({
    "symbolic-ref --short -q HEAD": "feat",
    "rev-parse --abbrev-ref --symbolic-full-name @{upstream}": "origin/feat",
    "config --get branch.feat.merge": "refs/heads/feat",
    "rev-parse --verify -q origin/feat^{commit}": "X",
    "merge-base HEAD origin/feat": "M",
    "symbolic-ref --short refs/remotes/origin/HEAD": "origin/main",
    "rev-parse --verify -q origin/main^{commit}": "X",
    "merge-base HEAD origin/main": "M",
    "merge-base --is-ancestor B M": "",
    "rev-list --count B..M": "2",
  });
  assert.deepEqual(upstreamOf("/r", { base: "B", run }), { ref: "origin/main", onto: "M", count: 2 });
  assert.ok(!calls.includes("rev-parse --verify -q origin/feat^{commit}"), `calls: ${JSON.stringify(calls)}`);
});

test("own main: origin/HEAD origin/main and main are both skipped, undefined", () => {
  const { run, calls } = fakeRun({
    "symbolic-ref --short -q HEAD": "main",
    "symbolic-ref --short refs/remotes/origin/HEAD": "origin/main",
    "rev-parse --verify -q origin/main^{commit}": "X",
    "merge-base HEAD origin/main": "M",
    "merge-base --is-ancestor B M": "",
    "rev-list --count B..M": "2",
    "rev-parse --verify -q main^{commit}": "X",
    "merge-base HEAD main": "M",
  });
  assert.equal(upstreamOf("/r", { base: "B", run }), undefined);
  assert.ok(!calls.includes("rev-parse --verify -q origin/main^{commit}"), `calls: ${JSON.stringify(calls)}`);
  assert.ok(!calls.includes("rev-parse --verify -q main^{commit}"), `calls: ${JSON.stringify(calls)}`);
});

test("a seen HEAD that is an ancestor of the merge-base with main is the branch's own: candidate skipped, undefined", () => {
  const { run } = fakeRun({
    "symbolic-ref --short -q HEAD": "feat",
    "rev-parse --verify -q main^{commit}": "M",
    "merge-base HEAD main": "M",
    "merge-base --is-ancestor S M": "",
    "merge-base --is-ancestor B M": "",
    "rev-list --count B..M": "1",
  });
  assert.equal(upstreamOf("/r", { base: "B", run, seen: ["S"] }), undefined);
});

test("a seen HEAD that is not an ancestor of the merge-base leaves the candidate in place", () => {
  const { run } = fakeRun({
    "symbolic-ref --short -q HEAD": "feat",
    "rev-parse --verify -q main^{commit}": "M",
    "merge-base HEAD main": "M",
    "merge-base --is-ancestor B M": "",
    "rev-list --count B..M": "2",
  });
  assert.deepEqual(upstreamOf("/r", { base: "B", run, seen: ["S"] }), { ref: "main", onto: "main", count: 2 });
});

test("a seen HEAD equal to base is not tested against the merge-base", () => {
  const { run, calls } = fakeRun({
    "symbolic-ref --short -q HEAD": "feat",
    "rev-parse --verify -q main^{commit}": "M",
    "merge-base HEAD main": "M",
    "merge-base --is-ancestor B M": "",
    "rev-list --count B..M": "2",
  });
  assert.deepEqual(upstreamOf("/r", { base: "B", run, seen: ["B"] }), { ref: "main", onto: "main", count: 2 });
  assert.equal(calls.filter((call) => call === "merge-base --is-ancestor B M").length, 1);
});
