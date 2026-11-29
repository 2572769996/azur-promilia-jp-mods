# Azur Promilia (JP) mods by LUK.GG

Mods for the Japanese PC client of Azur Promilia, picked from a Mods button inside the official
launcher. The first mod is **Localization**: the game's text in English, translated and
maintained by [aruraune](https://github.com/aruraune).

> Unofficial fan project, not affiliated with Manjuu or Yostar. It changes game files; the game
> uses an anti-cheat system. Use at your own risk.

## For players

### Windows

1. Download **`windows-install-azuprojp-mods.bat`** anywhere (your Downloads folder, or the
   launcher folder) and double-click it. It explains what it is about to do, then:
   - downloads the mods into `%LOCALAPPDATA%\luk-mods\azur-promilia-jp` (checked against the
     publisher's signature) and keeps a copy of itself there,
   - adds a Mods button to the official launcher,
   - starts the launcher.
2. In the launcher, click **Mods** in the bottom-left corner and pick a language under
   **Game Text Language**: the translation is downloaded and the game's text files are rebuilt.
   Then press Start as usual.

Change settings at any time from the same place (close the game first). The original Japanese is
always available. After a game update, the game files are rebuilt automatically the next time you
press Start. The mods check for their own updates when the launcher starts and every hour; the
button then says **Updates available**, and Update in the popup installs them.
An older signed release never replaces a newer installed core, including local test builds.
This is checked both when offering updates and again before installing them.
If an in-game hotfix repacks a modified label or camera cache file, the next mod build can
recover its original from the previous verified backups and checksum-verified hotfix data
(including a partial download). Recovery requires complete bundle coverage and a matching
pack size/CRC. The failed file is preserved; missing or unverified data is never accepted.

The Mods popup also offers two optional controls, both off by default:

- **Disable camera fade** keeps the player visible when the world camera looks up from below.
  It changes the world camera controller's `void_start_angle` to `-91`, located by its embedded
  type tree. Turning it off rebuilds the original camera configuration. An unfamiliar prefab
  layout is rejected before any game files are written.
- **Close launcher after starting the game** closes the launcher after a successful independent
  game start. This is a launcher preference: it saves immediately and does not rebuild game
  files. With it off, the launcher stays open and may be closed manually while the game runs.

The official launcher's game-file checks still run. The game process is detached from the
launcher and has no launcher-owned output pipes. Existing launch arguments are preserved;
`-start=azurpromilia_launcher` is supplied when no `-start=` argument is present. Auto-close is
skipped if the official start handler fails or the game is no longer running.

**If the Mods button disappears after a launcher update**, run
`%LOCALAPPDATA%\luk-mods\azur-promilia-jp\windows-install-azuprojp-mods.bat` again. Your
settings are kept.

To remove everything, use **Remove all mods** in the launcher's Mods popup or run
`windows-remove-azuprojp-mods.bat` in that folder: it puts the original game files back, returns
the launcher to normal and deletes this game's mod folder (settings, log and backups included).

### Linux / Steam Deck (Proton or Wine)

Same steps with `linux-install-azuprojp-mods.sh` (`sh linux-install-azuprojp-mods.sh`).
It finds the Proton/Wine prefix where the launcher is installed and runs the `.bat` inside it.
Set `WINEPREFIX=...` if it cannot find the prefix. *(Not yet tested on Linux.)*

## How it works

- **Nothing to install.** The scripts run the mods' JavaScript with the launcher's own program
  (`AZUPRO_JP_Gamelauncher.exe` in Node.js mode).
- **The mod folder** `%LOCALAPPDATA%\luk-mods\azur-promilia-jp`, outside the launcher and game
  folders, so updates and repairs of either never delete it:

  ```
  windows-install-azuprojp-mods.bat   run again after a launcher update
  windows-remove-azuprojp-mods.bat                    puts back the original game files and launcher
  log.txt                                every step the mods take
  core\                                  shared code every mod runs on
  mods\<mod>\                            each mod; translations only for the languages you pick
  data\settings.json  data\state.json    your settings; what was built
  data\backups\                          the original game files
  ```
- **The launcher.** `resources\app.asar` is renamed to `resources\launcher.asar` (unchanged) and a
  small `resources\app\` entry point loads the core, then starts the launcher as normal. The core
  adds the Mods button and popup and a status line above the game version.
  It does not touch login, accounts or the launcher's network traffic.
- **The game files** (download cache `AzurPromiliaJP_Data\.res`, never the installed files). Mods
  never write game files themselves: the core opens each original once, lets every enabled mod
  edit it, and writes it once.
  - the string pool (`raw_base_package`): changed text is appended and the IDs of changed strings
    point at it; nothing else in the file changes;
  - the pack holding the fixed menu labels (`default_package`); if the rebuilt label bundle no
    longer fits in its old place it is added at the end of the pack and that bundle's entry in
    `0release_default_package_<build>.bytes` (+ `.hash`) is updated.
  - the world camera prefab (`default_package`), only when Camera fade is enabled or its
    previous edit needs restoring. Pack and bundle sizes/CRCs and the manifest hash are updated.
    Edits to multiple bundles in one pack are merged into one output.

  Originals are saved to `data\backups` first and every build starts from them. Files are told
  apart by the CRC/size in the game's own manifest, so a file changed by another tool is never
  taken for an original. When a pack is neither the original nor a file the mods built (an
  in-game update can patch a changed pack into a new one; another tool may have changed it), its
  original is downloaded from the game's own servers (`gameServers` in `core/config.json`) and used
  only if it matches the manifest. After a game update the backups of files the game no longer
  uses are deleted. Remove all mods writes the originals back byte for byte.
- **Updates.** Every published file is listed with its SHA-256 in `release/manifest.json`, signed
  with the publisher's Ed25519 key. The mods only use files that match a manifest signed with the
  key they were installed with.

## Repository

```
windows-install-azuprojp-mods.bat / .sh   starter
windows-remove-azuprojp-mods.bat / .sh                     Remove all mods
core/
  config.json                       name, version, repository, publisher key
  launcher/   entry-point.js        copied into the launcher as resources\app\main.js
              launcher-hooks.js     inside the launcher: game-start check, updates, builds
              page-bridge.js        the only calls the launcher page can make
              mods-window.js        the Mods button and popup
              game-process.js       scoped independent game launch and optional launcher close
  install/    initialize.js  revert-all.js
  game-files/ build-game-files.js   original file -> every mod's edits -> written once
              originals-and-backups.js
              locate-game-files.js  finds the pool, tables and label bundle via the manifests
              build-worker.js
              bundle-output.js      merges bundle edits in a shared pack
  formats/    mmap-cipher.js string-pool.js table-data.js unitycn-bundle.js
              static-text-config.js yooasset-manifest.js lz4.js crc32.js csv.js
              camera-fade-config.js world-camera field reader/writer (embedded type tree)
  system/     find-launcher-and-game.js signed-updates.js mod-folder.js
mods/localization/
  mod.json                          what the mod is, which game files it edits, its settings
  translate-game-text.js            language CSV -> edits to the string pool and menu labels
  translations/  languages.json master.csv en.csv
mods/no-fade/  mod.json no-fade.js   optional world-camera fade control
maintainer-tools/
release/  manifest.json manifest.sig
```

### Writing a mod

A mod is a folder `mods/<id>/` with a `mod.json`:

```json
{
 "id": "localization",
 "name": "Localization",
 "version": "0.2.0",
 "entry": "translate-game-text.js",
 "edits": ["string-pool", "static-text-config"],
 "settings": [{ "key": "language", "type": "choice", "label": "Language", "default": "ja" }]
}
```

Its entry module exports:

| Export | Runs in | Does |
|---|---|---|
| `options(key, { dir })` | launcher | the choices of a `choice` setting: `[{ value, label }]` |
| `prepare({ settings, dir, fetch, log })` | launcher | downloads what the build needs (`fetch('translations/en.csv')` gets `mods/<id>/translations/en.csv`, signature checked); returns `{ inputs, fingerprint }` |
| `edits({ settings, inputs, game, log })` | build | returns `{ '<game file>': (editor) => stats }` |
| `summary({ settings, stats, dir })`, `badge(...)` | launcher | text for the Mods popup and the line above the game version |

Editors: `string-pool` has `count`, `bytes(id)`, `text(id)`, `set(id, text)`;
`static-text-config` has `entries`, `get(key)`, `set(key, text)`. `game.tables()` gives the
decoded table file. The Mods popup draws the settings from `mod.json`, so a mod needs no UI code.
`camera-fade-config` has `startAngle` and `setStartAngle(number)`; the core reads and rebuilds
the camera prefab and its containing pack. It never writes a fixed compressed-file offset.

## For translators

`mods/localization/translations/`:

| File | Columns | |
|---|---|---|
| `master.csv` | `jp, count, where` | Every Japanese string in the game, most used first. Generated from the game; do not edit. `where` = up to 3 places (table names, or `ui:<key>` for menu labels). |
| `<code>.csv` (e.g. `en.csv`) | `jp, translation` | One row per Japanese string, used wherever the game shows it (text and menu labels). |
| `languages.json` | | The languages offered in the launcher. |

The Japanese text is the key, so a line the game changes in an update simply shows Japanese
until its new text is translated. Keep placeholders (`{0}`, `{playerName}`) and tags
(`<color=#...>…</color>`) as they are. UTF-8, standard CSV quoting.

One script does everything, in an order that never loses work:

```
node maintainer-tools/update-translations.js        # or: ... update-translations.js en
```

1. **Merge:** finished lines in `translations/todo/<code>.csv` move into `<code>.csv` (new
   Japanese is added, existing Japanese gets the new translation). Lines whose `{placeholders}`
   or `<tags>` differ from the Japanese are listed for a check.
2. **Game text:** the installed game's original text is read and `master.csv` rewritten (new and
   removed lines are counted). Needs the game installed; `--no-game` skips it.
3. **Todo files and progress:** `translations/todo/<code>.csv` (`jp, translation`) is rewritten
   with every line still untranslated, and each language's progress is shown. If anything was
   merged, it offers to sign a release.

So the loop is: run it, fill in the `translation` column of the todo file (as many lines as you
like), run it again. The `todo` folder is never committed or published.

## For maintainers

One-time setup:

```
node maintainer-tools/create-signing-key.js        # -> ~/.luk-mods/signing-key.pem (keep it secret)
node maintainer-tools/set-repository.js <user>/<repo>
```

After every change (code or translations):

```
node maintainer-tools/sign-release.js              # writes and signs release/manifest.json
git add -A && git commit && git push
```

After a game update: `node maintainer-tools/update-translations.js` (see *For translators*).

To add a language: add `translations/<code>.csv` and an entry in `languages.json`, then sign a
release. To add a mod: add `mods/<id>/` (see *Writing a mod*), then sign a release.

Code contributions do not replace the publisher key or forge a release signature. Before
publishing these changes, the maintainer must run `sign-release.js` with the existing signing
key and commit the resulting release manifest and signature. A source-only PR is not a signed
player update.

Development checks (Node.js 18 or newer):

```
node --test tests
```

The tests use synthetic camera/manifest data and a renamed copy of Node as a dummy game process
to verify that it survives its parent exiting. They never start the installed game or change
its files. `LUKMODS_TEST_TEMP=<folder>` chooses where the temporary process test runs.
Actual in-game camera behavior and launcher auto-close still need a player acceptance check;
successful format round-trips and dummy-process tests alone do not establish game compatibility.

Development: `LUKMODS_SOURCE=<path to a checkout>` makes the scripts read from a local folder
instead of GitHub (and the installed mods keep updating from there); `LUKMODS_HOME=<folder>` uses
another mod folder; `LUKMODS_LAUNCHER=<path to AZUPRO_JP_Gamelauncher.exe>` uses another launcher
copy; `LUKMODS_TEST_USERDATA=<folder>` gives that copy its own settings folder;
`LUKMODS_DEV_SKIP_PROCESS_CHECK` / `LUKMODS_DEV_NO_START` skip the running-process checks and the
launcher start.

## Credits

**Special thanks to [aruraune](https://github.com/aruraune)**, who translated the game's text into
English and whose research into the game's file formats made this project possible.

- UnityCN bundle and manifest code ported from
  [ph1-st/ap-mod-launcher](https://github.com/ph1-st/ap-mod-launcher) (MIT).
- Menu label approach from
  [torikushiii/AzurPromiliaEnglish](https://github.com/torikushiii/AzurPromiliaEnglish) (MIT).
- Licences and details: [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

### Other Azur Promilia translation projects

Projects studied while building this one; they each take their own approach and are worth a look:

- [aruraune/ap-mixed-translation](https://github.com/aruraune/ap-mixed-translation)
- [Lani27/azur-promilia-english-patch](https://github.com/Lani27/azur-promilia-english-patch)
- [torikushiii/AzurPromiliaEnglish](https://github.com/torikushiii/AzurPromiliaEnglish)
- [sickerine/azurtl](https://github.com/sickerine/azurtl)
- [ph1-st/ap-mod-launcher](https://github.com/ph1-st/ap-mod-launcher)
- [KiboTL/text](https://github.com/KiboTL/text)
- [notnedar/ruza-lang](https://github.com/notnedar/ruza-lang)
- [wadorudu/i18n](https://github.com/wadorudu/i18n)
- [kowa-lski/azur-en-patch](https://gitlab.com/kowa-lski/azur-en-patch) (GitLab)
