'use strict';
// LUK.GG mods: launcher entry point, installed as resources\app\main.js.
//
// Electron starts resources\app\ only when there is no resources\app.asar, so the starter
// renamed the launcher's own app.asar to launcher.asar (its bytes are unchanged). This file loads
// the mods' core from the folder named in luk-mods.json, then starts the official launcher from
// launcher.asar exactly as before. If the mods fail to load, the launcher still starts normally.
const path = require('path');
const fs = require('fs');

const LAUNCHER = path.join(process.resourcesPath, 'launcher.asar');
let config = {};
try {
  config = JSON.parse(fs.readFileSync(path.join(__dirname, 'luk-mods.json'), 'utf8'));
} catch {}

function note(msg) {
  try {
    fs.appendFileSync(path.join(config.modDir || __dirname, 'log.txt'), `${new Date().toISOString()} [entry] ${msg}\n`);
  } catch {}
}

// Started with --luk-mod-window <mod id>: a mod's own window (e.g. the wiki) instead of the
// launcher, in its own process (core\launcher\mod-window.js).
const modWindow = process.argv.indexOf('--luk-mod-window');

if (modWindow > 0) {
  try {
    require(path.join(config.modDir, 'core', 'launcher', 'mod-window.js')).start({ modDir: config.modDir, modId: process.argv[modWindow + 1] });
  } catch (e) {
    note(`The mod window could not start. ${(e && e.stack) || e}`);
    require('electron').app.quit();
  }
} else {
  try {
    if (process.env.LUKMODS_TEST_USERDATA) require('electron').app.setPath('userData', process.env.LUKMODS_TEST_USERDATA);
    require(path.join(config.modDir, 'core', 'launcher', 'launcher-hooks.js')).init({ modDir: config.modDir, launcherAsar: LAUNCHER });
  } catch (e) {
    note(`The mods could not start; the launcher runs without them. ${(e && e.stack) || e}`);
  }

  const pkg = JSON.parse(fs.readFileSync(path.join(LAUNCHER, 'package.json'), 'utf8'));
  require(path.join(LAUNCHER, pkg.main || 'index.js'));
}
