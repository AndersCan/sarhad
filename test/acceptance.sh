#!/usr/bin/env bash
# Acceptance: 2 CREEPs, inferred return type shown as API change, reformat ignored, exit 1.
set -uo pipefail
HERE=$(cd "$(dirname "$0")/.." && pwd); R=${1:-$(mktemp -d)/fixture}
BETWEEN="node $HERE/src/cli.ts start ." bash "$HERE/test/fixture.sh" "$R" >/dev/null || exit 2
node "$HERE/src/cli.ts" check "$R" --json > "$R.json"; code=$?
node "$HERE/src/cli.ts" check "$R"
# Install hygiene: a dependency's install script does not run under .npmrc, and the grammars still resolve.
H=$(mktemp -d); mkdir "$H/dep"
echo '{"name":"dep","version":"1.0.0","scripts":{"postinstall":"touch ran"}}' > "$H/dep/package.json"
(cd "$H/dep" && npm pack --silent >/dev/null 2>&1) || { printf 'ACCEPTANCE FAIL\n  npm pack of the fixture dependency failed\n'; exit 1; }
echo '{"name":"host","version":"1.0.0","private":true,"dependencies":{"dep":"file:dep/dep-1.0.0.tgz"}}' > "$H/package.json"
cp "$HERE/.npmrc" "$H/" || { printf 'ACCEPTANCE FAIL\n  repo .npmrc not copied\n'; exit 1; }
(cd "$H" && npm install --no-audit --no-fund >/dev/null 2>&1) || { printf 'ACCEPTANCE FAIL\n  npm install of the fixture failed\n'; exit 1; }
[ -e "$H/node_modules/dep/package.json" ] || { printf 'ACCEPTANCE FAIL\n  fixture dependency not installed\n'; exit 1; }
if [ -e "$H/node_modules/dep/ran" ]; then printf 'ACCEPTANCE FAIL\n  dependency install script ran\n'; exit 1; fi
node --input-type=module -e "
import { LANGS } from '$HERE/src/lang.ts';
import { existsSync } from 'node:fs';
const missing = LANGS.filter((l) => !existsSync(l.wasm)).map((l) => l.id);
if (missing.length) { console.log('ACCEPTANCE FAIL\n  grammar wasm missing: ' + missing); process.exit(1); }
" || exit 1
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
