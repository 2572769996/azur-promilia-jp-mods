#!/bin/sh
# Azur Promilia (JP) mods by LUK.GG - Linux / Steam Deck: remove all mods.
# Runs windows-remove-azuprojp-mods.bat (next to this file, in the mod folder inside the launcher's Wine/Proton
# prefix). See linux-install-azuprojp-mods.sh for how the prefix and wine are found.
exec sh "$(cd "$(dirname "$0")" && pwd)/linux-install-azuprojp-mods.sh" --revert "$@"
