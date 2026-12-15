#!/usr/bin/env bash
# Runs the landing page demo for real: a small repo, three agents' scopes,
# `sarhad start`, three scripted agents, then `sarhad check`. Writes what the
# page shows to docs/src/landing/demo.json. Rerun after a report format change:
#   docs/scripts/landing-demo.sh
set -euo pipefail
HERE=$(cd "$(dirname "$0")/../.." && pwd)
OUT="$HERE/docs/src/landing/demo.json"
R=$(mktemp -d)/shop
trap 'rm -rf "$(dirname "$R")"' EXIT
mkdir -p "$R/src" "$R/.scopes"; cd "$R"
git init -q; git config user.email demo@example.com; git config user.name demo

cat > tsconfig.json <<'JSON'
{ "compilerOptions": { "strict": true, "target": "es2022", "module": "nodenext", "skipLibCheck": true }, "include": ["src"] }
JSON
cat > src/price.ts <<'TS'
export interface Line {
  price: number;
  qty: number;
}

export function total(lines: Line[]): number {
  return lines.reduce((sum, line) => sum + line.price * line.qty, 0);
}
TS
cat > src/checkout.ts <<'TS'
import { total, type Line } from "./price.js";

export function checkout(lines: Line[]): string {
  return `Pay ${total(lines)}`;
}
TS
cat > src/search.ts <<'TS'
export function search(names: string[], query: string): string[] {
  return names.filter((name) => name.includes(query));
}
TS
cat > src/app.ts <<'TS'
import { checkout } from "./checkout.js";
import { search } from "./search.js";

export function main(query: string): string {
  const found = search(["tea", "teapot", "cup"], query);
  return checkout(found.map(() => ({ price: 4, qty: 1 })));
}
TS
cat > .scopes/pricing.yaml <<'YAML'
src/price.ts:
  edit: [total]
  add: true
YAML
cat > .scopes/checkout.yaml <<'YAML'
src/checkout.ts:
  edit: [checkout]
YAML
cat > .scopes/search.yaml <<'YAML'
src/search.ts:
  edit: [search]
YAML
# A fixed date keeps the base commit, and so the page, the same on every run.
git add -A; GIT_AUTHOR_DATE=2026-01-01T00:00:00Z GIT_COMMITTER_DATE=2026-01-01T00:00:00Z git commit -qm base

sarhad() { node "$HERE/src/cli.ts" "$@"; }
scopes_out=$(sarhad scopes .)
start_out=$(sarhad start .)

# pricing: rounds the total and adds a discount helper, inside its scope
cat > src/price.ts <<'TS'
export interface Line {
  price: number;
  qty: number;
}

export function total(lines: Line[]): number {
  const sum = lines.reduce((acc, line) => acc + line.price * line.qty, 0);
  return Math.round(sum * 100) / 100;
}

export function applyDiscount(amount: number, percent: number): number {
  return total([{ price: amount * (1 - percent / 100), qty: 1 }]);
}
TS
# checkout: shows the currency, inside its scope
cat > src/checkout.ts <<'TS'
import { total, type Line } from "./price.js";

export function checkout(lines: Line[]): string {
  return `Pay $${total(lines).toFixed(2)}`;
}
TS
# search: ignores case, inside its scope; then "tidies" main in app.ts, which no scope allows
cat > src/search.ts <<'TS'
export function search(names: string[], query: string): string[] {
  const needle = query.toLowerCase();
  return names.filter((name) => name.toLowerCase().includes(needle));
}
TS
cat > src/app.ts <<'TS'
import { checkout } from "./checkout.js";
import { search } from "./search.js";

export function main(query: string): string {
  const found = search(["tea", "teapot", "cup"], query.trim());
  return checkout(found.map(() => ({ price: 4, qty: 1 })));
}
TS

code=0
raw=$(sarhad check .) || code=$?
# Timings and the temp folder vary run to run; fixed ones keep the committed file stable.
tidy() { sed -E -e 's/\(([0-9]+) ms\)/(120 ms)/' -e "s#$R#~/shop#g" <<<"$1"; }
# The page tells the story of exactly one CREEP, main in src/app.ts; a crash or a changed verdict must not be recorded.
creeps=$(grep -c "CREEP (" <<<"$raw" || true)
if [ "$code" != 1 ] || [ "$creeps" != 1 ] || ! grep -qE '^  ~ main .*CREEP \(' <<<"$raw"; then
  printf 'landing-demo: expected exit 1 and one CREEP on main, got exit %s and %s CREEP lines:\n%s\n' "$code" "$creeps" "$raw" >&2
  exit 1
fi
report=$(tidy "$raw")
start_out=$(tidy "$start_out")
mkdir -p "$(dirname "$OUT")"
node -e '
const fs = require("fs");
const [out, scopesOut, startOut, report, code] = process.argv.slice(1);
const scopes = {};
for (const file of fs.readdirSync(".scopes").sort()) scopes[file.replace(/\.yaml$/, "")] = fs.readFileSync(".scopes/" + file, "utf8").trimEnd();
fs.writeFileSync(out, JSON.stringify({ scopes, scopesOut, startOut, report, exit: Number(code) }, null, 2) + "\n");
' "$OUT" "$scopes_out" "$start_out" "$report" "$code"
printf "%s\n%s\n%s\n" "$scopes_out" "$start_out" "$report"
