#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
fixture=$(mktemp -d /tmp/mootool-native-tls.XXXXXX)
pid=""
cleanup() {
  if [[ -n "$pid" ]]; then kill "$pid" 2>/dev/null || true; fi
  rm -rf "$fixture"
}
trap cleanup EXIT
/usr/bin/openssl req -x509 -nodes -newkey rsa:2048 -keyout "$fixture/key.pem" -out "$fixture/certificate.pem" -days 1 -subj '/CN=127.0.0.1' -addext 'subjectAltName=IP:127.0.0.1' >/dev/null 2>&1
python3 scripts/http-tls-fixture.py "$fixture" >"$fixture/server.log" 2>&1 &
pid=$!
for i in {1..60}; do [[ -s "$fixture/port" ]] && break; sleep 0.1; done
[[ -s "$fixture/port" ]]
MOOTOOL_NATIVE_TLS_FIXTURE_URL="https://127.0.0.1:$(cat "$fixture/port")/fixture" swift test "$@"
wait "$pid"
pid=""
grep -qx 'TLS_REJECTED_BEFORE_HTTP' "$fixture/result"
echo 'PASS: actual synthetic untrusted TLS handshake rejected before HTTP or Bearer credential transmission'
