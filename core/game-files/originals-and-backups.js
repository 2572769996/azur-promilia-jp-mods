'use strict';
// Recognising the game's original files, saving and restoring them, and deleting old backups.
//
// Every build starts from the original bytes of each file it changes:
//   - an untouched original (it matches its entry in the game's manifest) is copied to
//     data\backups\<package>\<file> the first time it is seen;
//   - a file a build wrote (recorded in data\state.json with its SHA-256) is replaced by that
//     backup, which is checked against the SHA-256 recorded when it was saved;
//   - anything else was changed by another tool, and the build stops without touching it.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const files = require('./locate-game-files');
const manifest = require('../formats/yooasset-manifest');

const md5 = (buf) => crypto.createHash('md5').update(buf).digest('hex');

class ForeignFileError extends Error {}

const REPAIR_HINT = "use the game's resource check (Settings > Other > Resource Integrity) or the launcher's Full Repair";
const BACKUPS = 'backups';

// ---------------------------------------------------------------- state

/** data\state.json: { files: { <game file>: record }, fingerprint, gameDir, builds, stats, mods } */
function loadState(dataDir) {
  try {
    const s = JSON.parse(fs.readFileSync(path.join(dataDir, 'state.json'), 'utf8'));
    s.files = s.files || {};
    return s;
  } catch {
    return { files: {} };
  }
}

function saveState(dataDir, state) {
  fs.mkdirSync(dataDir, { recursive: true });
  files.writeAtomic(path.join(dataDir, 'state.json'), JSON.stringify(state, null, 1));
}

// ---------------------------------------------------------------- targets

const backupRel = (target) => path.join(BACKUPS, target.pkg, target.backupName);

/** A pack file, checked against its entry in the original manifest. */
function packTarget(t) {
  return { ...t, backupName: t.name + '.r', isOriginal: (buf) => files.isOriginal(buf, t) };
}

/** The default_package manifest; its .hash file holds the MD5 of the manifest. */
function manifestTarget(gameDir) {
  const file = manifest.manifestFile(files.resDir(gameDir), 'default_package');
  if (!file) throw new Error("The game's default_package manifest was not found.");
  const hashFile = file.replace(/\.bytes$/, '.hash');
  return {
    file,
    hashFile,
    pkg: 'default_package',
    role: 'manifest',
    name: path.basename(file),
    backupName: path.basename(file),
    isOriginal: (buf) => {
      try {
        return fs.readFileSync(hashFile, 'utf8').trim() === md5(buf);
      } catch {
        return true;
      }
    },
  };
}

// ---------------------------------------------------------------- originals

/** The original bytes of a target file (see the top of this file). */
function originalOf(target, dataDir, state, log) {
  const cur = fs.readFileSync(target.file);
  const backup = path.join(dataDir, backupRel(target));
  const rec = state.files[target.file];
  const ours = rec && rec.builtSha === files.sha256(cur);
  if (!ours && target.isOriginal(cur)) {
    let saved = null;
    try {
      saved = fs.readFileSync(backup);
    } catch {}
    if (!saved || !saved.equals(cur)) {
      log(`Saving a copy of the original ${path.basename(target.file)} to data\\${backupRel(target)}`);
      fs.mkdirSync(path.dirname(backup), { recursive: true });
      files.writeAtomic(backup, cur);
    }
    return cur;
  }
  if (ours) {
    let saved;
    try {
      saved = fs.readFileSync(backup);
    } catch {
      throw new Error(`The saved original of ${path.basename(target.file)} is missing. To get it back, ${REPAIR_HINT}, then try again.`);
    }
    if (files.sha256(saved) !== rec.originalSha) throw new Error(`The saved original of ${path.basename(target.file)} is damaged. To get it back, ${REPAIR_HINT}.`);
    return saved;
  }
  throw new ForeignFileError(
    `${path.basename(target.file)} (${target.pkg}) has been changed by another tool or is damaged. ` +
      `Remove other translation patches or mods first (or ${REPAIR_HINT}), then try again.`,
  );
}

/** A file the game reads only (never changed by a build) must still be the original. */
function requireOriginal(target, buf) {
  if (!files.isOriginal(buf, target)) {
    throw new ForeignFileError(
      `The game's ${path.basename(target.file)} (${target.pkg}) has been changed by another tool. The mods never change it. ` +
        `Remove other translation patches or mods first (or ${REPAIR_HINT}), then try again.`,
    );
  }
}

/** Record a file a build wrote, so the next build recognises it and can restore its original. */
function recordBuilt(state, target, data, original) {
  const st = fs.statSync(target.file);
  state.files[target.file] = {
    role: target.role,
    backup: backupRel(target),
    hashFile: target.hashFile || null,
    builtSha: files.sha256(data),
    originalSha: files.sha256(original),
    size: st.size,
    mtimeMs: st.mtimeMs,
  };
}

/** Write a game file (and its .hash file, for a manifest) unless it already has these bytes. */
function writeGameFile(target, data, log, gameDir) {
  if (fs.readFileSync(target.file).equals(data)) return false;
  log(`Writing ${path.relative(gameDir, target.file)}`);
  files.writeAtomic(target.file, data);
  if (target.hashFile) files.writeAtomic(target.hashFile, md5(data));
  return true;
}

// ---------------------------------------------------------------- restore and clean up

/** Put every file a build wrote back to its original (Remove all mods). Returns how many. */
function restoreAll({ dataDir, log = () => {} }) {
  const state = loadState(dataDir);
  let restored = 0;
  for (const [file, rec] of Object.entries(state.files)) {
    let cur;
    try {
      cur = fs.readFileSync(file);
    } catch {
      delete state.files[file];
      continue;
    }
    if (files.sha256(cur) !== rec.builtSha) {
      log(`${path.basename(file)} has changed since it was built (probably a game update); leaving it as it is.`);
      delete state.files[file];
      continue;
    }
    const saved = fs.readFileSync(path.join(dataDir, rec.backup));
    if (files.sha256(saved) !== rec.originalSha) throw new Error(`The saved original of ${path.basename(file)} is damaged. To get it back, ${REPAIR_HINT}.`);
    log(`Restoring the original ${path.basename(file)}`);
    files.writeAtomic(file, saved);
    if (rec.hashFile) files.writeAtomic(rec.hashFile, md5(saved));
    delete state.files[file];
    restored++;
  }
  state.fingerprint = null;
  state.mods = {};
  state.stats = null;
  saveState(dataDir, state);
  return restored;
}

function walkFiles(dir) {
  const out = [];
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walkFiles(p));
    else out.push(p);
  }
  return out;
}

/**
 * After a successful build: delete the backups of files the game no longer uses (a game update
 * replaced them with files of new names). `current` are the targets of that build, which were
 * found through the game's current manifests; their backups, and any a state record still needs,
 * are kept. Returns { deleted, bytes }.
 */
function deleteOldBackups({ dataDir, current, state, log = () => {} }) {
  const root = path.join(dataDir, BACKUPS);
  const keep = new Set(current.map((t) => path.resolve(dataDir, backupRel(t)).toLowerCase()));
  for (const rec of Object.values(state.files)) keep.add(path.resolve(dataDir, rec.backup).toLowerCase());
  let deleted = 0;
  let bytes = 0;
  for (const file of walkFiles(root)) {
    if (keep.has(path.resolve(file).toLowerCase())) continue;
    let size = 0;
    try {
      size = fs.statSync(file).size;
      fs.unlinkSync(file);
    } catch (e) {
      log(`Could not delete the old backup ${path.relative(dataDir, file)}: ${e.message}`);
      continue;
    }
    deleted++;
    bytes += size;
    log(`Deleted the old backup data\\${path.relative(dataDir, file)} (the game no longer uses that file).`);
  }
  for (const dir of fs.existsSync(root) ? fs.readdirSync(root) : []) {
    try {
      fs.rmdirSync(path.join(root, dir)); // only succeeds when empty
    } catch {}
  }
  if (deleted) log(`Freed ${bytes >= 1e6 ? `${(bytes / 1e6).toFixed(1)} MB` : `${Math.ceil(bytes / 1e3)} KB`} of old backups.`);
  return { deleted, bytes };
}

module.exports = {
  ForeignFileError,
  REPAIR_HINT,
  md5,
  loadState,
  saveState,
  backupRel,
  packTarget,
  manifestTarget,
  originalOf,
  requireOriginal,
  recordBuilt,
  writeGameFile,
  restoreAll,
  deleteOldBackups,
};
