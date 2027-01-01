#!/bin/bash
# Build and verify a locally signed Studio preview. Never publishes the package.
set -euo pipefail
cd "$(dirname "$0")/../.."
root=$PWD
mode=${1:-}
if [[ $# -gt 1 || ( -n "$mode" && "$mode" != --test-infra-updates ) ]]; then
  echo "Usage: bash eidolon/distribution/mac.sh [--test-infra-updates]" >&2
  exit 1
fi
if [[ -z "$mode" && -n "${STUDIO_INFRA_POLICY_FILE:-}" ]]; then
  export STUDIO_INFRA_POLICY_FILE
  STUDIO_INFRA_POLICY_FILE=$(realpath "$STUDIO_INFRA_POLICY_FILE")
fi
if [[ "$(uname -sm)" != 'Darwin arm64' ]]; then
  echo "Studio currently requires a Mac running arm64." >&2
  exit 1
fi
cache=apps/desktop/.desktop-build/targets/mac-arm64
if [[ ! -x "$cache/electron/Electron.app/Contents/MacOS/Electron" || ! -x "$cache/runtime/primary-runtime/dependencies/node/bin/node" ]]; then
  echo "Run pnpm run build:artifacts and pnpm -C apps/desktop run prepare:runtime first." >&2
  exit 1
fi
node --import tsx/esm --test eidolon/distribution/*.test.mjs
unset DSH_CLIENT_BUILD_PROFILE
export STUDIO_WORK
STUDIO_WORK=$(mktemp -d /private/tmp/eidolon-studio.XXXXXX)
echo "Studio build directory: $STUDIO_WORK"
headers=$(dirname "$(command -v node)")/../include
bash eidolon/distribution/stage.sh
mkdir -p "$STUDIO_WORK/toolchain/bin"
cp -c "$STUDIO_WORK/runtime/primary-runtime/dependencies/node/bin/node" "$STUDIO_WORK/toolchain/bin/"
cp -cR "$headers" "$STUDIO_WORK/toolchain/"
export PATH="$STUDIO_WORK/toolchain/bin:$PATH"
export DSH_CLIENT_COMMIT_HASH DSH_CLIENT_TITLE DSH_CLIENT_VERSION
DSH_CLIENT_COMMIT_HASH=$(cut -c1-7 "$STUDIO_WORK/revision")
DSH_CLIENT_TITLE=$(node -p "require('./eidolon/brand/product.json').name")
DSH_CLIENT_VERSION=$(node -p "require('./apps/cli/package.json').version")
node eidolon/distribution/overlay.mjs "$STUDIO_WORK"
cd "$STUDIO_WORK/source"
pnpm run build:artifacts --serial
pnpm run build:check
pnpm -C apps/desktop run build:native --arch arm64
node eidolon/distribution/infra.mjs "$STUDIO_WORK"
node --import tsx/esm eidolon/distribution/tree.mjs
if [[ "$mode" = --test-infra-updates ]]; then
  trap 'rm -f "$STUDIO_WORK/lab-private.pem"' EXIT
  node eidolon/distribution/updates/lab-build.mjs
  node eidolon/distribution/updates/lab.mjs
  mkdir -p "$root/.artifacts/studio"
  evidence=$(mktemp -d "$root/.artifacts/studio/upgrade.XXXXXX")
  cp -R "$STUDIO_WORK/update-evidence/" "$evidence/"
  echo "Verified update scenarios: $evidence"
  exit 0
fi
node eidolon/distribution/bundle.mjs
node --import tsx/esm eidolon/distribution/sign.mjs runtime
node --import tsx/esm eidolon/distribution/sign.mjs shell
bash eidolon/distribution/image.sh
dmg=$(cat "$STUDIO_WORK/dmg-path")
dest="$root/.artifacts/studio"
mkdir -p "$dest"
name=$(basename "$dmg")
name=${name// /-}
if [[ -e "$dest/$name" ]]; then dest=$(mktemp -d "$dest/build.XXXXXX"); fi
cp -c "$dmg" "$dest/$name"
cp "$STUDIO_WORK/compatibility.json" "$STUDIO_WORK/overlay.json" "$STUDIO_WORK/signed.json" "$(cat "$STUDIO_WORK/app-path")/Contents/Resources/studio-components.json" "$dest/"
(cd "$dest" && shasum -a 256 "$name" > SHA256SUMS)
echo "Verified disk image: $dest/$name"
