#!/bin/sh
set -eu
root="$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)"
cd "$root"

mkdir -p data .cache/macos/tmp
test_directory="$(mktemp -d "$root/data/macos-test.XXXXXX")"
trap 'rm -rf "$test_directory"' EXIT HUP INT TERM
node_path="$(command -v node)"
export HOST=127.0.0.1 PORT="${NOVA_MAC_TEST_PORT:-4387}"
export DATABASE_URL="file:$test_directory/server.db"
export DATA_DIR="$test_directory/server"
export MEDIA_ROOTS= SCAN_INTERVAL_MINUTES=0 TMPDIR="$root/.cache/macos/tmp"
npm run db:migrate

/usr/bin/swiftc -parse-as-library -swift-version 5 -target "$(uname -m)-apple-macosx13.0" \
    -module-cache-path "$test_directory/module-cache" \
    apps/macos/Server.swift apps/macos/tests/Smoke.swift -o "$test_directory/smoke"
if ! "$test_directory/smoke" "$root" "$test_directory" "$node_path"; then
    if [ -f "$test_directory/chromium.log" ]; then tail -25 "$test_directory/chromium.log" >&2; fi
    exit 1
fi
