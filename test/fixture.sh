#!/usr/bin/env bash
# Builds the fixture repo, records the base, then runs a scripted fake swarm.
set -euo pipefail
R=${1:?fixture dir}
rm -rf "$R"; mkdir -p "$R/src" "$R/tests" "$R/.scopes"; cd "$R"
git init -q; git config user.email f@x; git config user.name fixture

cat > tsconfig.json <<'EOF'
{ "compilerOptions": { "strict": true, "target": "es2022", "module": "nodenext", "declaration": true, "skipLibCheck": true },
  "include": ["src", "tests"] }
EOF
cat > src/parse.ts <<'EOF'
export interface Options {
  trim: boolean;
}

export interface Header {
  name: string;
  value: string;
}

export function parseHeader(line: string, opts: Options) {
  const i = line.indexOf(":");
  const name = line.slice(0, i);
  const value = line.slice(i + 1);
  return { name, value: opts.trim ? value.trim() : value };
}
EOF
cat > src/format.ts <<'EOF'
import type { Header } from "./parse.js";

export function pad(s: string, n: number): string { return s.length >= n ? s : s + " ".repeat(n - s.length); }

export function formatHeader(h: Header): string {
  return `${pad(h.name, 10)}: ${h.value}`;
}
EOF
cat > src/app.ts <<'EOF'
import { parseHeader } from "./parse.js";
import { formatHeader } from "./format.js";

export function main(lines: string[]): string[] {
  return lines.map((l) => formatHeader(parseHeader(l, { trim: true })));
}
EOF
cat > tests/parse.test.ts <<'EOF'
import { parseHeader } from "../src/parse.js";

export function parsesEmpty() {
  const h = parseHeader(":", { trim: true });
  if (h.name !== "") throw new Error("name");
}

export function parsesHeader() {
  const h = parseHeader("a: b", { trim: true });
  if (h.value !== "b") throw new Error("value");
}
EOF
cat > .scopes/parser.yaml <<'EOF'
src/parse.ts:
  edit: [parseHeader, Options]
  add: true
EOF
cat > .scopes/tests.yaml <<'EOF'
tests/parse.test.ts: append
EOF
cat > .scopes/format.yaml <<'EOF'
src/format.ts:
  edit: [formatHeader]
EOF
git add -A; git commit -qm base
eval "${BETWEEN:-true}"   # sarhad start runs here

# ---- fake swarm (uncommitted, shared tree) ----
# 1 in scope: Options gains a field (sig change) + new helper (add: true)
# 4 inferred return type change: parseHeader can now return null (no annotation)
cat > src/parse.ts <<'EOF'
export interface Options {
  trim: boolean;
  strict?: boolean;
}

export interface Header {
  name: string;
  value: string;
}

export function parseHeader(line: string, opts: Options) {
  const i = line.indexOf(":");
  if (i < 0) return null;
  const name = line.slice(0, i);
  const value = line.slice(i + 1);
  return { name, value: opts.trim ? value.trim() : value };
}

function helperX(s: string) {
  return s.toLowerCase();
}
EOF
# 5 cosmetic reformat of pad (not in any scope -> must be ignored)
cat > src/format.ts <<'EOF'
import type { Header } from "./parse.js";

export function pad(s: string, n: number): string {
  return s.length >= n ? s : s + " ".repeat(n - s.length);
}

export function formatHeader(h: Header): string {
  return `${pad(h.name, 10)}: ${h.value}`;
}
EOF
# 3 unrelated file: main body edit (CREEP); also breaks types via null return
cat > src/app.ts <<'EOF'
import { parseHeader } from "./parse.js";
import { formatHeader } from "./format.js";

export function main(lines: string[]): string[] {
  return lines.filter((l) => l.length > 0).map((l) => formatHeader(parseHeader(l, { trim: true })));
}
EOF
# 2 existing test edited under append-only (CREEP) + one appended test (ok)
cat > tests/parse.test.ts <<'EOF'
import { parseHeader } from "../src/parse.js";

export function parsesEmpty() {
  const h = parseHeader(":", { trim: false });
  if (h.name !== "") throw new Error("name");
}

export function parsesHeader() {
  const h = parseHeader("a: b", { trim: true });
  if (h.value !== "b") throw new Error("value");
}

export function rejectsNoColon() {
  if (parseHeader("abc", { trim: true }) !== null) throw new Error("null");
}
EOF
echo "fixture ready at $R "
