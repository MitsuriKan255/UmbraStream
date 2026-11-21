#!/bin/sh
# Compila UmbraStream Player, la app cliente para Mac con Apple Silicon que se conecta a un servidor de UmbraStream.
set -eu

if [ "$(uname -s)" != Darwin ]; then
    printf '%s\n' 'UmbraStream Player se compila en macOS.' >&2
    exit 1
fi

root="$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)"
cd "$root"
bundle="${NOVA_PLAYER_OUTPUT:-$root/.cache/player/UmbraStream Player.app}"
mkdir -p "$root/.cache/player" "$(dirname "$bundle")"
work="$(mktemp -d "$root/.cache/player/build.XXXXXX")"
trap 'rm -rf "$work"' EXIT HUP INT TERM
contents="$work/UmbraStream Player.app/Contents"
mkdir -p "$contents/MacOS" "$contents/Resources"

cp apps/player/Info.plist "$contents/Info.plist"
version="$(node --print 'require("./package.json").version')"
/usr/libexec/PlistBuddy -c "Set :CFBundleShortVersionString $version" "$contents/Info.plist"
/usr/libexec/PlistBuddy -c "Set :CFBundleVersion $version" "$contents/Info.plist"
/usr/bin/plutil -lint "$contents/Info.plist" >/dev/null
cp apps/player/connect.html "$contents/Resources/connect.html"

node --input-type=module - "$contents/Resources/UmbraStream.icns" <<'JS'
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
].map(async ([type, size]) => record(type, await sharp('apps/web/public/umbra.svg', { density: 1600 }).resize(size, size).png().toBuffer())));
await writeFile(process.argv[2], record('icns', Buffer.concat(images)));
JS

/usr/bin/swiftc -O -parse-as-library -swift-version 5 -target arm64-apple-macosx13.0 \
    -module-cache-path "$work/module-cache" -Xlinker -rpath -Xlinker @executable_path/../Frameworks \
    apps/player/Player.swift apps/player/NativePlayer.swift -o "$contents/MacOS/NovaStreamPlayer"

# libmpv (LGPL) para el reproductor nativo. release.mjs la descarga y verifica; sin ella la app usa el reproductor web.
if [ -n "${NOVA_LIBMPV_DIR:-}" ]; then
    mkdir -p "$contents/Frameworks" "$contents/Resources/Licencias"
    cp "$NOVA_LIBMPV_DIR"/*.dylib "$contents/Frameworks/"
    cp apps/player/licenses/* "$contents/Resources/Licencias/"
fi
/usr/bin/codesign --force --sign - "$work/UmbraStream Player.app"
/usr/bin/codesign --verify --deep --strict "$work/UmbraStream Player.app"
rm -rf "$bundle"
mv "$work/UmbraStream Player.app" "$bundle"
printf 'App compilada en %s\n' "$bundle"
