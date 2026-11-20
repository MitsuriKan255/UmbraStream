#!/bin/sh
# Compila NovaStream Media Player, la app cliente universal (Apple Silicon e Intel) que se conecta a un servidor de NovaStream.
set -eu

if [ "$(uname -s)" != Darwin ]; then
    printf '%s\n' 'NovaStream Media Player se compila en macOS.' >&2
    exit 1
fi

root="$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)"
cd "$root"
bundle="${NOVA_PLAYER_OUTPUT:-$root/.cache/player/NovaStream Media Player.app}"
mkdir -p "$root/.cache/player" "$(dirname "$bundle")"
work="$(mktemp -d "$root/.cache/player/build.XXXXXX")"
trap 'rm -rf "$work"' EXIT HUP INT TERM
contents="$work/NovaStream Media Player.app/Contents"
mkdir -p "$contents/MacOS" "$contents/Resources"

cp apps/player/Info.plist "$contents/Info.plist"
version="$(node --print 'require("./package.json").version')"
/usr/libexec/PlistBuddy -c "Set :CFBundleShortVersionString $version" "$contents/Info.plist"
/usr/libexec/PlistBuddy -c "Set :CFBundleVersion $version" "$contents/Info.plist"
/usr/bin/plutil -lint "$contents/Info.plist" >/dev/null
cp apps/player/connect.html "$contents/Resources/connect.html"

node --input-type=module - "$contents/Resources/NovaStream.icns" <<'JS'
import sharp from 'sharp';
import { writeFile } from 'node:fs/promises';

function record(type, data) {
  const header = Buffer.alloc(8);
  header.write(type);
  header.writeUInt32BE(data.length + 8, 4);
  return Buffer.concat([header, data]);
}
const images = await Promise.all([
  ['icp4',16], ['icp5',32], ['icp6',64], ['ic07',128], ['ic08',256], ['ic09',512], ['ic10',1024]
].map(async ([type, size]) => record(type, await sharp('apps/web/public/nova.svg', { density: 1600 }).resize(size, size).png().toBuffer())));
await writeFile(process.argv[2], record('icns', Buffer.concat(images)));
JS

for arch in arm64 x86_64; do
    /usr/bin/swiftc -O -parse-as-library -swift-version 5 -target "$arch-apple-macosx13.0" \
        -module-cache-path "$work/module-cache-$arch" apps/player/Player.swift -o "$work/player-$arch"
done
/usr/bin/lipo -create "$work/player-arm64" "$work/player-x86_64" -output "$contents/MacOS/NovaStreamPlayer"
/usr/bin/codesign --force --sign - "$work/NovaStream Media Player.app"
/usr/bin/codesign --verify --deep --strict "$work/NovaStream Media Player.app"
rm -rf "$bundle"
mv "$work/NovaStream Media Player.app" "$bundle"
printf 'App compilada en %s\n' "$bundle"
