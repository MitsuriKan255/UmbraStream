#!/bin/sh
# Crea el instalador de macOS con UmbraStream Server y UmbraStream Player.
# Uso: sh scripts/build-pkg.sh <UmbraStream.app del servidor> <UmbraStream Player.app> <versión> <salida.pkg>
set -eu

server="$1"; player="$2"; version="$3"; output="$4"
root="$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)"
work="$(mktemp -d "$root/.cache/pkg.XXXXXX")"
trap 'rm -rf "$work"' EXIT HUP INT TERM

payload="$work/payload/Applications"
mkdir -p "$payload" "$work/scripts" "$work/resources"
/usr/bin/ditto "$server" "$payload/UmbraStream Server.app"
/usr/bin/ditto "$player" "$payload/UmbraStream Player.app"
cp "$root/scripts/pkg/preinstall" "$root/scripts/pkg/postinstall" "$work/scripts/"
chmod 755 "$work/scripts/preinstall" "$work/scripts/postinstall"
for page in welcome conclusion; do
    sed "s/{{version}}/$version/g" "$root/scripts/pkg/$page.html" > "$work/resources/$page.html"
done

# Las apps se instalan siempre en Aplicaciones, aunque haya otra copia con el mismo identificador en otra carpeta.
/usr/bin/pkgbuild --analyze --root "$work/payload" "$work/components.plist" >/dev/null
count="$(/usr/libexec/PlistBuddy -c 'Print' "$work/components.plist" | grep -c 'RootRelativeBundlePath')"
index=0
while [ "$index" -lt "$count" ]; do
    /usr/libexec/PlistBuddy -c "Add :$index:BundleIsRelocatable bool false" "$work/components.plist"
    index=$((index + 1))
done

/usr/bin/pkgbuild --root "$work/payload" --install-location / --component-plist "$work/components.plist" \
    --scripts "$work/scripts" --identifier local.novastream.installer --version "$version" "$work/UmbraStream.pkg" >/dev/null

cat > "$work/distribution.xml" <<XML
<?xml version="1.0" encoding="utf-8"?>
<installer-gui-script minSpecVersion="2">
    <title>UmbraStream $version</title>
    <welcome file="welcome.html" mime-type="text/html"/>
    <conclusion file="conclusion.html" mime-type="text/html"/>
    <options customize="never" require-scripts="false" hostArchitectures="arm64"/>
    <domains enable_localSystem="true" enable_currentUserHome="false" enable_anywhere="false"/>
    <volume-check>
        <allowed-os-versions><os-version min="13.5"/></allowed-os-versions>
    </volume-check>
    <choices-outline><line choice="novastream"/></choices-outline>
    <choice id="novastream" visible="false"><pkg-ref id="local.novastream.installer"/></choice>
    <pkg-ref id="local.novastream.installer" version="$version" onConclusion="none">UmbraStream.pkg</pkg-ref>
</installer-gui-script>
XML

mkdir -p "$(dirname "$output")"
/usr/bin/productbuild --distribution "$work/distribution.xml" --resources "$work/resources" --package-path "$work" "$output" >/dev/null
printf 'Instalador creado en %s\n' "$output"
