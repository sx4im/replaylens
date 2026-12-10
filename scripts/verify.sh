#!/usr/bin/env bash
# Verification gate. Exit non-zero on any failure. Prints a compact summary.
set -u
cd "$(dirname "$0")/.."
fail=0
run() {
  local name="$1"; shift
  echo "::: $name"
  if "$@"; then echo "::: $name OK"; else echo "::: $name FAILED"; fail=1; fi
}
has_script() { node -e "process.exit(require('./package.json').scripts?.['$1']?0:1)"; }
for s in lint typecheck build test; do
  if has_script "$s"; then run "$s" pnpm run "$s"; else echo "::: $s SKIPPED (no script)"; fi
done
[ $fail -eq 0 ] && echo "VERIFY: PASS" || echo "VERIFY: FAIL"
exit $fail
