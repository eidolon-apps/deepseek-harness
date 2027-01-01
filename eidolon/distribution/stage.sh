#!/bin/bash
# Materialize tracked DSH inputs without secrets, VCS metadata or mutable build outputs.
set -euo pipefail
cd "$(dirname "$0")/../.."
: "${STUDIO_WORK:?Set STUDIO_WORK to a private empty build directory}"
mkdir -p "$STUDIO_WORK"
work=$(cd "$STUDIO_WORK" && pwd -P)
case "$work" in "$PWD"|"$PWD"/*) echo "Use a directory outside the checkout" >&2; exit 1;; esac
source_tree="$work/source"
mkdir "$source_tree"
node eidolon/distribution/compatibility.mjs --list | rsync -a --from0 --files-from=- ./ "$source_tree/"
rsync -aR --exclude=node_modules --exclude=lib --exclude=.venv --exclude=__pycache__ --exclude='.env*' --exclude='*.tsbuildinfo' --exclude=dist --exclude=.pytest_cache \
  eidolon/brand eidolon/distribution eidolon/docs/studio/distribution/assets eidolon/packages/infra \
  eidolon/package.json eidolon/pnpm-* eidolon/tsconfig.base.json "$source_tree/"
# APFS clones preserve the installed pnpm topology without sharing any writable inode.
# Discover nested workspaces as well (including vendor/im and native/system/packages).
git ls-files -z -- package.json '*/package.json' ':!eidolon' > "$work/manifests"
printf '%s\0' eidolon/package.json eidolon/packages/infra/package.json >> "$work/manifests"
while IFS= read -r -d '' manifest; do
  p=${manifest%/*}
  if [[ "$manifest" = package.json ]]; then p=.; fi
  if [[ -d "$p/node_modules" && -d "$source_tree/$p" ]]; then
    cp -cR "$p/node_modules" "$source_tree/$p/"
  fi
done < "$work/manifests"
git rev-parse HEAD > "$work/revision"
cp -cR apps/desktop/.desktop-build/targets/mac-arm64/electron "$work/electron"
mkdir -p "$work/runtime"
cp -cR apps/desktop/.desktop-build/targets/mac-arm64/runtime/primary-runtime "$work/runtime/"
cp -cR apps/desktop/scripts/node-bin "$work/runtime/bin"
chmod +x "$work/runtime/bin/node"
