#!/bin/bash
# uBlock Origin for the app: the release from its GitHub, put with the build's resources
# (Meridian.app/Contents/Resources/ublock on macOS, ublock/ next to the executable elsewhere) and
# loaded as a component extension while "Block ads and trackers" is on (adblock.h). It does what
# the subresource filter's rules (tools/adblock.sh) can't: YouTube's ads, cosmetic filtering and
# scriptlets. Its filter lists (EasyList, EasyPrivacy, uBlock's own) come in the folder and update
# themselves in the browser; the extension itself is pinned here, so a new one is a change in
# this file (its ID stays: it comes from Meridian's own key).
#   chromium/tools/ublock.sh [out_dir]      (default: out/Release)
# uBlock Origin is by Raymond Hill & contributors, GPLv3 (LICENSE.txt in the folder).
set -euo pipefail
DIR="${CHROMIUM_DIR:-$HOME/repos/chromium}"
HERE="$(cd "$(dirname "$0")" && pwd)"
. "$HERE/platform.sh"
OUT="$DIR/src/${1:-out/Release}"
VERSION=1.78.0
SHA256=7f2eed1dd9ad6e8d50b7dedfd483c476afa4ae7284cf1dac00472f6460eeb50e
NAME="uBlock0_$VERSION.chromium.zip"
DEST="$(meridian_resources "$OUT")/ublock"
# Already this version.
grep -q "\"version\": \"$VERSION\"" "$DEST/manifest.json" 2>/dev/null && exit 0
cache="${MERIDIAN_VENDOR_CACHE:-$HERE/../.vendor}/ublock"
mkdir -p "$cache"
[ -s "$cache/$NAME" ] || curl -fsSL --retry 3 -o "$cache/$NAME" \
  "https://github.com/gorhill/uBlock/releases/download/$VERSION/$NAME"
# A download that didn't finish: delete the file and run again.
if command -v shasum >/dev/null; then
  echo "$SHA256  $cache/$NAME" | shasum -a 256 -c -
else
  echo "$SHA256  $cache/$NAME" | sha256sum -c -
fi
rm -rf "$DEST.tmp"
mkdir -p "$DEST.tmp"
unzip -q "$cache/$NAME" -d "$DEST.tmp"
# The zip holds one folder, uBlock0.chromium.
mv "$DEST.tmp/uBlock0.chromium" "$DEST"
rmdir "$DEST.tmp"
echo "uBlock Origin $VERSION: $DEST"
