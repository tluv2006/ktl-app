#!/bin/sh
# Downloads the latest Forge desktop release into the forge-app volume (skips if that version is already there).
# Set FORGE_URL to a specific .tar.bz2 to pin a version.
set -eu
F=${FORGE_DIR:-/forge}
U=${FORGE_USER:-/forge-user}
command -v apk >/dev/null && apk add --no-cache curl jq bzip2 tar >/dev/null
mkdir -p "$F" "$U/decks/commander"
URL="${FORGE_URL:-}"
if [ -z "$URL" ]; then
  REL=$(curl -fsSL -H 'Accept: application/vnd.github+json' https://api.github.com/repos/Card-Forge/forge/releases/latest)
  TAG=$(echo "$REL" | jq -r .tag_name)
  URL=$(echo "$REL" | jq -r '[.assets[] | select(.name | test("forge-gui-desktop.*\\.tar\\.bz2$"))][0].browser_download_url // empty')
  [ -n "$URL" ] || URL=$(echo "$REL" | jq -r '[.assets[] | select(.name | test("\\.tar\\.bz2$"))][0].browser_download_url // empty')
  if [ -z "$URL" ]; then
    echo "Could not find a Forge .tar.bz2 in release $TAG. Assets were:"; echo "$REL" | jq -r '.assets[].name'
    echo "Set FORGE_URL in sim/docker/.env to the desktop .tar.bz2 link and run this again."; exit 1
  fi
else
  TAG=$(basename "$URL" .tar.bz2)
fi
if [ -f "$F/VERSION" ] && [ "$(cat "$F/VERSION")" = "$TAG" ] && [ -f "$F/forge.sh" ]; then
  echo "Forge $TAG is already installed."
else
  TMPF=$(mktemp)
  echo "Downloading Forge $TAG ..."
  curl -fL --retry 3 "$URL" -o "$TMPF"
  find "$F" -mindepth 1 -maxdepth 1 -exec rm -rf {} +
  tar -xjf "$TMPF" -C "$F"
  if [ ! -f "$F/forge.sh" ]; then
    SH=$(find "$F" -maxdepth 3 -name forge.sh | head -1)
    [ -n "$SH" ] || { echo "No forge.sh in that archive."; exit 1; }
    D=$(dirname "$SH"); mv "$D"/* "$F"/ && rmdir "$D" 2>/dev/null || true
  fi
  rm -f "$TMPF"
  chmod +x "$F"/*.sh 2>/dev/null || true
  echo "$TAG" > "$F/VERSION"
  echo "Forge $TAG installed."
fi
# Hide Forge's bundled pre-constructed decks so the deck pickers only show KTL decks.
# They're moved, not deleted: set FORGE_SHOW_PRECONS=1 and run this again to bring them back.
H="$F/.hidden-precons"
for d in commanderprecons precons; do
  SRC="$F/res/quest/$d"
  [ -d "$SRC" ] || continue
  if [ "${FORGE_SHOW_PRECONS:-0}" = "1" ]; then
    [ -d "$H/$d" ] && { cp -a "$H/$d/." "$SRC/" && rm -rf "$H/$d"; echo "Restored Forge's $d."; }
  else
    mkdir -p "$H/$d"
    if [ -n "$(ls -A "$SRC" 2>/dev/null)" ]; then cp -a "$SRC/." "$H/$d/" && find "$SRC" -mindepth 1 -delete; echo "Hid Forge's $d ($(ls "$H/$d" | wc -l) decks)."; fi
  fi
done
chown -R 1000:1000 "$F" "$U" 2>/dev/null || true
