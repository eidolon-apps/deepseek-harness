#!/bin/bash
# Seal a local drag-to-install disk image. No publication or notarization stage.
set -euo pipefail
: "${STUDIO_WORK:?Run the Studio build first}"
cd "$STUDIO_WORK/source"
test -f "$STUDIO_WORK/signed.json"
app=$(cat "$STUDIO_WORK/app-path")
name=$(basename "$app" .app)
version=$(/usr/libexec/PlistBuddy -c 'Print CFBundleShortVersionString' "$app/Contents/Info.plist")
dmg="$STUDIO_WORK/$name-$version-arm64.dmg"
image=$(mktemp -d "$STUDIO_WORK/image.XXXXXX")
codesign --verify --deep --strict "$app"
cp -cR "$app" "$image/"
ln -s /Applications "$image/Applications"
hdiutil create -quiet -fs APFS -format UDZO -imagekey zlib-level=6 -volname "$name" -srcfolder "$image" "$dmg"
node --import tsx/esm eidolon/distribution/sign.mjs image "$dmg"
hdiutil verify "$dmg"
mount=$(mktemp -d "$STUDIO_WORK/mount.XXXXXX")
hdiutil attach -nobrowse -readonly -mountpoint "$mount" "$dmg"
trap 'hdiutil detach "$mount"' EXIT
codesign --verify --deep --strict "$mount/$name.app"
node eidolon/distribution/smoke.mjs "$mount/$name.app"
printf '%s\n' "$dmg" > "$STUDIO_WORK/dmg-path"
shasum -a 256 "$dmg"
