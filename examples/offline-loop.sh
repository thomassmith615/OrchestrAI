#!/usr/bin/env bash
# The propose, review, decide loop end to end, offline, in a throwaway repository.
#
#   npm run build
#   bash examples/offline-loop.sh            # passing checks
#   bash examples/offline-loop.sh --failing  # the sample's test fails after apply
#
# Uses the deterministic mock provider: no key, no network, no cost. Nothing is
# written outside a new temporary directory, which is left in place for
# inspection and printed at the end.
set -u

ORCH="node $(cd "$(dirname "$0")/.." && pwd)/dist/cli/main.js"
FAILING=0
[ "${1:-}" = "--failing" ] && FAILING=1

WORK=$(mktemp -d)
cd "$WORK" || exit 1

run() {
  echo
  echo "\$ orch $*"
  $ORCH "$@"
  echo "[exit $?]"
}

# A small Node project with one real test.
git init -q
git config user.email "demo@example.test"
git config user.name "Demo"
cat > package.json <<'JSON'
{ "name": "sample", "version": "0.0.0", "type": "module", "scripts": { "test": "node --test" } }
JSON
echo 'export const sum = (a, b) => a + b;' > sum.js
if [ "$FAILING" = 1 ]; then
  # Passes until a file named MOCK.md appears, which is what the proposal adds.
  cat > sum.test.js <<'JS'
import test from "node:test";
import assert from "node:assert";
import { existsSync } from "node:fs";
import { sum } from "./sum.js";
test("sum", () => assert.equal(sum(2, 2), 4));
test("no stray markdown at the root", () => assert.equal(existsSync("MOCK.md"), false));
JS
else
  cat > sum.test.js <<'JS'
import test from "node:test";
import assert from "node:assert";
import { sum } from "./sum.js";
test("sum", () => assert.equal(sum(2, 2), 4));
JS
fi
git add -A && git commit -qm "sample project"

run init
run provider add mock
git add -A && git commit -qm "orchestrai config"

run propose "add a marker file"
echo; echo "\$ git status --porcelain   # a proposal writes nothing to the tree"
git status --porcelain -- . ':!.orchestrai'
run propose show
run propose reject
run propose apply                # nothing open to apply

run propose "add a marker file"
run propose apply
echo; echo "\$ git status --porcelain"
git status --porcelain -- . ':!.orchestrai'

# MOCK.md is now an uncommitted change, so a further apply is refused: a clean
# tree is what keeps `git checkout .` a complete undo.
run propose "add a marker file"
run propose apply

echo
echo "sample repository left at $WORK"
