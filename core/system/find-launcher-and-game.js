'use strict';
// Finding the game folder. The official launcher remembers it in its local storage (Chromium
// LevelDB) as "downloadPath"; that is read as plain bytes, then checked on disk.
const fs = require('fs');
const path = require('path');
const { isGameDir } = require('../game-files/locate-game-files');

const LAUNCHER_NAME = 'AZUPRO_JP_Gamelauncher';

function launcherUserData() {
  const appData = process.env.APPDATA || path.join(process.env.USERPROFILE || '', 'AppData', 'Roaming');
  return path.join(appData, LAUNCHER_NAME);
}

function jsonStringAt(text, from) {
  const q = text.indexOf('"', from);
  if (q < 0 || q - from > 8) return null;
  let i = q + 1;
  while (i < text.length && i - q < 1024) {
    if (text[i] === '\\') i += 2;
    else if (text[i] === '"') {
      try {
        return JSON.parse(text.slice(q, i + 1));
      } catch {
        return null;
      }
    } else i++;
  }
  return null;
}

/** Game folders the launcher has recorded, newest first. */
function fromLauncherStorage(userData = launcherUserData()) {
  const dir = path.join(userData, 'Local Storage', 'leveldb');
  let names;
  try {
    names = fs.readdirSync(dir).filter((n) => /\.(log|ldb)$/i.test(n));
  } catch {
    return [];
  }
  const found = [];
  const files = names.map((n) => path.join(dir, n)).sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
  for (const file of files) {
    const buf = fs.readFileSync(file);
    // Chromium stores Latin-1 values as bytes and others as UTF-16, so read it both ways.
    const texts = [buf.toString('latin1'), buf.toString('utf16le'), buf.subarray(1).toString('utf16le')];
    for (const text of texts) {
      for (const key of ['downloadPath', '"path":']) {
        let at = text.lastIndexOf(key);
        for (let guard = 0; at >= 0 && guard < 50; guard++) {
          const value = jsonStringAt(text, at + key.length);
          if (typeof value === 'string' && /[\\/]/.test(value) && !found.includes(value)) found.push(value);
          at = at > 0 ? text.lastIndexOf(key, at - 1) : -1;
        }
      }
    }
  }
  return found;
}

/** The game folder: the one given, then the launcher's record, then common places. */
function findGameDir({ hint, launcherDir } = {}) {
  const tried = [];
  const check = (d) => {
    if (!d || tried.includes(d)) return null;
    tried.push(d);
    return isGameDir(d) ? d : null;
  };
  let hit = check(hint);
  if (hit) return hit;
  for (const d of fromLauncherStorage()) if ((hit = check(d))) return hit;
  if (launcherDir) if ((hit = check(path.join(path.dirname(launcherDir), 'AZUPRO_JP')))) return hit;
  for (const drive of 'CDEFGHIJKLMNOPQRSTUVWXYZ') {
    if ((hit = check(`${drive}:\\YostarGames\\AZUPRO_JP`))) return hit;
  }
  return null;
}

module.exports = { LAUNCHER_NAME, launcherUserData, fromLauncherStorage, findGameDir };
