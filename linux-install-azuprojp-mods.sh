#!/bin/sh
# Azur Promilia (JP) mods by LUK.GG - Linux / Steam Deck starter (Proton or Wine).
#
#   sh linux-install-azuprojp-mods.sh
# It finds the Wine/Proton prefix where the official launcher is installed and runs
# windows-install-azuprojp-mods.bat inside it, exactly as on Windows (the .bat is downloaded
# next to this file first if it is missing). The mods are set up inside that prefix, in
# drive_c/users/<user>/AppData/Local/luk-mods/azur-promilia-jp.
#   WINEPREFIX=/path/to/pfx sh linux-install-azuprojp-mods.sh    use a specific prefix
#   WINE=/path/to/wine sh linux-install-azuprojp-mods.sh         use a specific wine binary
#   sh linux-install-azuprojp-mods.sh --revert                   run windows-remove-azuprojp-mods.bat instead
set -eu

REPO="luk-gg/azur-promilia-jp-mods"
BRANCH="main"
DIR=$(cd "$(dirname "$0")" && pwd)
SCRIPT="windows-install-azuprojp-mods.bat"
[ "${1:-}" = "--revert" ] && SCRIPT="windows-remove-azuprojp-mods.bat"

say() { printf '  %s\n' "$*"; }

if [ ! -f "$DIR/$SCRIPT" ]; then
  say "Downloading $SCRIPT from github.com/$REPO"
  url="https://raw.githubusercontent.com/$REPO/$BRANCH/$SCRIPT"
  if command -v curl >/dev/null 2>&1; then curl -fsSL "$url" -o "$DIR/$SCRIPT"
  else wget -q "$url" -O "$DIR/$SCRIPT"; fi
fi

# --- find the prefix: the one whose registry knows the launcher
has_launcher() { [ -f "$1/system.reg" ] && grep -qi 'AZUPRO_JP_Gamelauncher.exe' "$1/system.reg"; }
PREFIX=""
APPID=""
if [ -n "${WINEPREFIX:-}" ] && has_launcher "$WINEPREFIX"; then PREFIX="$WINEPREFIX"; fi
if [ -z "$PREFIX" ]; then
  libs="$HOME/.steam/steam $HOME/.local/share/Steam $HOME/.var/app/com.valvesoftware.Steam/.local/share/Steam"
  for vdf in "$HOME/.steam/steam/steamapps/libraryfolders.vdf" "$HOME/.local/share/Steam/steamapps/libraryfolders.vdf"; do
    [ -f "$vdf" ] && libs="$libs $(sed -n 's/^[[:space:]]*"path"[[:space:]]*"\(.*\)"/\1/p' "$vdf")"
  done
  for lib in $libs; do
    for pfx in "$lib"/steamapps/compatdata/*/pfx; do
      if [ -d "$pfx" ] && has_launcher "$pfx"; then PREFIX="$pfx"; APPID=$(basename "$(dirname "$pfx")"); break 2; fi
    done
  done
fi
if [ -z "$PREFIX" ] && has_launcher "$HOME/.wine"; then PREFIX="$HOME/.wine"; fi
if [ -z "$PREFIX" ]; then
  say "No Wine/Proton prefix with the Azur Promilia launcher was found."
  say "Run it again with WINEPREFIX=/path/to/the/prefix (the folder that contains drive_c)."
  exit 1
fi
say "Prefix: $PREFIX"

# --- find wine: the prefix's own Proton build, else protontricks, else wine on PATH
WINE_BIN="${WINE:-}"
if [ -z "$WINE_BIN" ] && [ -n "$APPID" ] && [ -f "$PREFIX/../config_info" ]; then
  fonts=$(grep -m1 '/files/share/fonts/\|/dist/share/fonts/' "$PREFIX/../config_info" || true)
  for cand in "${fonts%/share/fonts/*}/bin/wine" "${fonts%/share/fonts/*}/bin/wine64"; do
    [ -x "$cand" ] && WINE_BIN="$cand" && break
  done
fi

if [ -z "$WINE_BIN" ] && [ -n "$APPID" ] && command -v protontricks >/dev/null 2>&1; then
  say "Using protontricks for Steam app $APPID"
  WIN_PATH=$(protontricks -c "wine winepath -w '$DIR/$SCRIPT'" "$APPID" 2>/dev/null | tail -n 1)
  exec protontricks -c "wine cmd /c '$WIN_PATH'" "$APPID"
fi
[ -z "$WINE_BIN" ] && WINE_BIN=$(command -v wine || true)
if [ -z "$WINE_BIN" ]; then
  say "Wine was not found. Install wine or protontricks, or run with WINE=/path/to/wine."
  exit 1
fi
say "Wine: $WINE_BIN"
export WINEPREFIX="$PREFIX"
WIN_PATH=$("$WINE_BIN" winepath -w "$DIR/$SCRIPT" 2>/dev/null | tail -n 1)
exec "$WINE_BIN" cmd /c "$WIN_PATH"
