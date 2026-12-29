#!/bin/sh
# Run from the DSH workspace so its launcher owns the profile and browser handoff.
set -eu
cd "$(dirname "$0")/../.."
export DSH_HOME="${DSH_HOME:-$HOME/.dsh/eidolon-dev}"
host=127.0.0.1
port=3104
mode=$1
shift
if [ "$#" -gt 0 ] && { [ "$mode" = reload ] || [ "$#" -ne 1 ] || [ "$1" != --no-open ]; }; then
  echo 'Only dev:web and start:web accept --no-open. Other options are unsupported.' >&2
  exit 2
fi
node eidolon/dev/prepare.mjs "$mode" "$host" "$port"
if [ "$mode" != reload ]; then
  set -- --patch "$DSH_HOME/eidolon-web.generated.yml" --host "$host" --port "$port" "$@"
  if [ -f "$DSH_HOME/infra.yml" ]; then
    set -- --patch "$DSH_HOME/infra.yml" "$@"
  fi
  exec pnpm dsh web --patch apps/web/tests/pin-browse-picker.overlay.yml "$@"
fi
