'use strict';
// The mod folder: %LOCALAPPDATA%\luk-mods\azur-promilia-jp (LUKMODS_HOME overrides it).
//
// Installed files keep the same paths as in the repository:
//   core\...                     the shared code (downloaded)
//   mods\<id>\...                each mod (downloaded; translation CSVs only when picked)
//   *.bat, *.sh                  the starter and revert scripts
// Created on this PC, never downloaded:
//   data\settings.json           enabled mods, their settings, the game folder
//   data\state.json              what was built, from which originals
//   data\backups\                original game files
//   log.txt                      every step, in plain words
const path = require('path');
const fs = require('fs');

const GAME_ID = 'azur-promilia-jp';

function defaultModDir() {
  if (process.env.LUKMODS_HOME) return path.resolve(process.env.LUKMODS_HOME);
  const local = process.env.LOCALAPPDATA || path.join(process.env.USERPROFILE || require('os').homedir(), 'AppData', 'Local');
  return path.join(local, 'luk-mods', GAME_ID);
}

/** Top-level scripts are published next to core\ and mods\. */
const isScript = (rel) => !rel.includes('/') && /\.(bat|sh)$/i.test(rel);

/**
 * Files every install gets: core, each mod's code and mod.json, the scripts. A mod's CSV files
 * (translations) are downloaded only when they are picked; master.csv is never downloaded.
 */
const isInstalledByDefault = (rel) =>
  rel.startsWith('core/') || isScript(rel) || (rel.startsWith('mods/') && !rel.toLowerCase().endsWith('.csv'));

/** Where a published file goes in the mod folder (null: not part of an install). */
function localPath(modDir, rel) {
  if (rel.startsWith('core/') || rel.startsWith('mods/') || isScript(rel)) return path.join(modDir, ...rel.split('/'));
  return null;
}

const codeFiles = (manifest) => Object.keys(manifest.files).filter(isInstalledByDefault);

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 1));
  fs.renameSync(tmp, file);
}

const dataDir = (modDir) => path.join(modDir, 'data');
const settingsFile = (modDir) => path.join(dataDir(modDir), 'settings.json');

/** { source?, gameDir?, mods: { <id>: { <setting>: value } } } */
function loadSettings(modDir) {
  const s = readJson(settingsFile(modDir), {});
  s.mods = s.mods || {};
  return s;
}
const saveSettings = (modDir, s) => writeJson(settingsFile(modDir), s);

/** Append a line to log.txt (kept under ~1 MB). */
function logLine(modDir, tag, msg) {
  const file = path.join(modDir, 'log.txt');
  try {
    if (fs.statSync(file).size > 1024 * 1024) fs.renameSync(file, file + '.old');
  } catch {}
  try {
    fs.mkdirSync(modDir, { recursive: true });
    fs.appendFileSync(file, `${new Date().toISOString()} [${tag}] ${msg}\n`);
  } catch {}
}

module.exports = { GAME_ID, defaultModDir, isScript, isInstalledByDefault, localPath, codeFiles, readJson, writeJson, dataDir, loadSettings, saveSettings, logLine };
