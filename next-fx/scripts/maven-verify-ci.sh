#!/usr/bin/env bash
# Retry only an explicit Maven Central transport failure, never a test/compiler failure.
set -euo pipefail
log="$(mktemp)"
trap 'rm -f "$log"' EXIT
for attempt in 1 2 3; do
  set +e
  ./mvnw -B --no-transfer-progress clean verify 2>&1 | tee "$log"
  result="${PIPESTATUS[0]}"
  set -e
  if [[ "$result" == 0 ]]; then exit 0; fi
  if [[ "$attempt" == 3 ]] || ! grep -Eq 'Could not transfer artifact .*repo\.maven\.apache\.org/maven2.*(No route to host|Connection reset|Read timed out|Connect timed out|Connection refused|Temporary failure in name resolution|503 Service Unavailable)' "$log" || grep -Eq '(There are test failures|Compilation failure|Failures: [1-9]|Errors: [1-9])' "$log"; then
    exit "$result"
  fi
  echo "Explicit temporary Maven Central transport failure; retry $attempt/2 with unchanged TLS and source."
  sleep $((attempt * 8))
done
