import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { refusalLine } from "./layer.ts";

const base = "1a2b3c4d5e6f";

test("refusalLine prints a repo path that needs quoting so the copied command starts that repo", () => {
  for (const repo of ["/w/my repo", "/w/it's"]) {
    const line = refusalLine([{ agent: "a", why: "changed since recorded" }], { base, repo });
    const printed = /then run (sarhad start .*?) again, or replace the plan with (sarhad start .*)$/.exec(line);
    assert.ok(printed, line);
    const [, start, replan] = printed;
    // Give the words after `sarhad start` to sh as the user would paste them: the repo path must arrive as one argument.
    function words(command: string): string[] {
      const rest = command.slice("sarhad start ".length);
      const out = execFileSync("sh", ["-c", `printf '%s\\n' ${rest}`], { encoding: "utf8" });
      return out.slice(0, -1).split("\n");
    }
    assert.deepEqual(words(start), [repo]);
    assert.deepEqual(words(replan), ["--replan", repo]);
  }
});
