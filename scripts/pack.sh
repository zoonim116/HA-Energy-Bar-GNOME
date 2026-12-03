#!/usr/bin/env bash
# Packs the extension into dist/<uuid>.shell-extension.zip.
#   scripts/pack.sh            version from metadata.json
#   scripts/pack.sh 0.2.0      sets version-name in the packed metadata.json
#   scripts/pack.sh install    packs and installs for the current user (on GNOME)
set -euo pipefail
cd "$(dirname "$0")/.."

UUID=ha-energy-bar@zoonim116.github.io
ZIP="dist/$UUID.shell-extension.zip"
ARG=${1:-}

# Validate the schema when the tool is there (GNOME 44+ compiles it on install).
if command -v glib-compile-schemas >/dev/null; then
  glib-compile-schemas --strict --dry-run "$UUID/schemas"
fi

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cp -R "$UUID"/. "$tmp"/
rm -f "$tmp/schemas/gschemas.compiled"
if [[ -n "$ARG" && "$ARG" != install ]]; then
  perl -pi -e "s/\"version-name\": \"[^\"]*\"/\"version-name\": \"$ARG\"/" "$tmp/metadata.json"
fi

mkdir -p dist
rm -f "$ZIP"
(cd "$tmp" && zip -qr -X "$OLDPWD/$ZIP" .)
echo "packed $ZIP"

if [[ "$ARG" == install ]]; then
  gnome-extensions install --force "$ZIP"
  echo "installed; on Wayland log out and back in (or use a nested shell), then:"
  echo "  gnome-extensions enable $UUID"
fi
