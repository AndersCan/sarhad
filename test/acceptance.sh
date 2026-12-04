#!/usr/bin/env bash
# Acceptance: 2 CREEPs, inferred return type shown as API change, reformat ignored, exit 1.
set -uo pipefail
HERE=$(cd "$(dirname "$0")/.." && pwd); R=${1:-$(mktemp -d)/fixture}
BETWEEN="node $HERE/src/cli.ts start ." bash "$HERE/test/fixture.sh" "$R" >/dev/null || exit 2
node "$HERE/src/cli.ts" check "$R" --json > "$R.json"; code=$?
node "$HERE/src/cli.ts" check "$R"
node -e '
const j = JSON.parse(require("fs").readFileSync(process.argv[1]));
const fail = [];
const creeps = j.changes.filter(c => c.creep).map(c => c.file + "::" + c.path).sort();
if (JSON.stringify(creeps) !== JSON.stringify(["src/app.ts::main", "tests/parse.test.ts::parsesEmpty"])) fail.push("creeps: " + creeps);
const ph = j.changes.find(c => c.path === "parseHeader");
if (!ph?.api?.after?.includes("| null")) fail.push("parseHeader return type not shown as API change");
if (!j.cosmetic.includes("src/format.ts::pad") || j.changes.some(c => c.path === "pad")) fail.push("reformat not ignored");
if (j.exit !== 1 || +process.argv[2] !== 1) fail.push("exit " + process.argv[2]);
console.log(fail.length ? "ACCEPTANCE FAIL\n  " + fail.join("\n  ") : "ACCEPTANCE PASS"); process.exit(fail.length ? 1 : 0);
' "$R.json" "$code"
