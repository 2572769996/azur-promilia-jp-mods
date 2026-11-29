'use strict';
// Building the game files: original file -> every enabled mod's edits -> written once.
//
// Mods never write game files. Each mod's edits() returns, per game file it edits, a function
// that receives an editor for that file. The core opens each original once, lets every mod
// edit it in turn, then writes the result. So two mods can edit the same file.
//
// Game files the mods can edit (all in the download cache, AzurPromiliaJP_Data\.res):
//   'string-pool'         raw_base_package: every text in the game (story, quests, items, menus)
//   'static-text-config'  default_package: the fixed interface labels (buttons, toggles)
// When the rebuilt label bundle no longer fits in its old place it is added at the end of its
// pack, and its entry in default_package's manifest (+ .hash) is pointed at it.
// The table file (raw_streaming_package) is only read.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const mmap = require('../formats/mmap-cipher');
const pool = require('../formats/string-pool');
const unitycn = require('../formats/unitycn-bundle');
const staticText = require('../formats/static-text-config');
const manifest = require('../formats/yooasset-manifest');
const { crc32 } = require('../formats/crc32');
const files = require('./locate-game-files');
const originals = require('./originals-and-backups');

const EDITABLE = ['string-pool', 'static-text-config'];

// ---------------------------------------------------------------- opening the game

/** The originals of every file a build may change, plus lazy access to the tables. */
async function openGame({ gameDir, dataDir, state, log }) {
  const poolT = originals.packTarget(files.findPool(gameDir));
  const tableT = files.findTables(gameDir);
  const tablesRaw = await originals.readOnlyOriginal(tableT, fs.readFileSync(tableT.file), log);
  const poolOriginal = await originals.originalOf(poolT, dataDir, state, log);
  const { seed: poolSeed, data: poolPlain } = mmap.decode(poolOriginal);
  const info = pool.parse(poolPlain);

  const g = { gameDir, poolT, poolOriginal, poolSeed, poolPlain, info, labelsT: null, labelsOriginal: null, manifestT: null, manifestOriginal: null, m: null };
  let tablePlain = null;
  g.tables = () => tablePlain || (tablePlain = mmap.decode(tablesRaw).data);

  const labelsId = pool.find(poolPlain, info, files.STATIC_LABELS_ASSET);
  if (labelsId > 0) {
    g.manifestT = originals.manifestTarget(gameDir);
    g.manifestOriginal = await originals.originalOf(g.manifestT, dataDir, state, log);
    g.m = manifest.parse(g.manifestOriginal);
    g.labelsT = originals.packTarget(files.findLabels(gameDir, labelsId, g.m));
    g.labelsOriginal = await originals.originalOf(g.labelsT, dataDir, state, log);
  }
  return g;
}

/** The label bundle inside its pack: { bundle, cipher, payload, node, cab }. */
function openLabels(g) {
  const { offset, size } = g.labelsT.slot;
  const bundle = unitycn.parse(g.labelsOriginal.subarray(offset, offset + size));
  const cipher = unitycn.makeCipher(bundle.cnBlob);
  const payload = unitycn.payload(bundle, cipher);
  if (bundle.nodes.length !== 1) throw new Error('unexpected bundle layout');
  const node = bundle.nodes[0];
  return { bundle, cipher, payload, node, cab: payload.subarray(node.offset, node.offset + node.size) };
}

// ---------------------------------------------------------------- editors given to the mods

/**
 * String pool editor. IDs stay the same; changed strings are added at the end of the pool.
 *   count          number of string IDs
 *   bytes(id)      the original UTF-8 bytes (fast; null for a null string)
 *   text(id)       the current text (with earlier mods' changes)
 *   set(id, text)  replace the text of one ID
 */
function poolEditor(g) {
  const changes = new Map();
  return {
    count: g.info.count,
    bytes: (id) => pool.bytes(g.poolPlain, g.info, id),
    text: (id) => (changes.has(id) ? changes.get(id) : pool.get(g.poolPlain, g.info, id)),
    set: (id, text) => {
      if (text === pool.get(g.poolPlain, g.info, id)) changes.delete(id);
      else changes.set(id, String(text));
    },
    changes,
  };
}

/**
 * Interface label editor.
 *   entries          [{ key, value }] the original labels
 *   get(key)         the current text
 *   set(key, text)   replace one label
 */
function labelsEditor(entries) {
  const original = new Map(entries.map((e) => [e.key, e.value]));
  const changes = new Map();
  return {
    entries,
    get: (key) => (changes.has(key) ? changes.get(key) : original.get(key)),
    set: (key, text) => {
      if (!original.has(key)) return;
      if (text === original.get(key)) changes.delete(key);
      else changes.set(key, String(text));
    },
    changes,
  };
}

/** What a game context gives a mod's edits(): the game folder and read access to the tables. */
const gameContext = (g) => ({ gameDir: g.gameDir, tables: g.tables, poolCount: g.info.count });

// ---------------------------------------------------------------- building

/** A stable fingerprint of everything a build depends on (mods, settings, downloaded inputs). */
function fingerprintOf(coreVersion, mods) {
  const parts = mods.map((m) => ({ id: m.id, version: m.version, settings: m.settings, inputs: m.fingerprint || null }));
  return crypto.createHash('sha256').update(JSON.stringify({ coreVersion, mods: parts })).digest('hex');
}

/**
 * Build the game files for the enabled mods.
 * opts: { gameDir, dataDir, fingerprint, mods: [{ id, version, settings, inputs, module }], log, progress }
 * Each mod's module.edits({ settings, inputs, game, log }) returns { <game file>: (editor) => stats }.
 */
async function build(opts) {
  const { gameDir, dataDir } = opts;
  const log = opts.log || (() => {});
  const progress = opts.progress || (() => {});
  const state = originals.loadState(dataDir);
  const warnings = [];
  const modStats = {};

  progress(0.02, 'Reading the game files');
  const g = await openGame({ gameDir, dataDir, state, log });
  const ctx = gameContext(g);

  // Ask every mod what it wants to change.
  const plans = [];
  for (const mod of opts.mods) {
    modStats[mod.id] = {};
    const edits = (await mod.module.edits({ settings: mod.settings, inputs: mod.inputs, game: ctx, log })) || {};
    for (const target of Object.keys(edits)) {
      if (!EDITABLE.includes(target)) throw new Error(`The mod "${mod.id}" tries to edit "${target}", which the core does not know.`);
    }
    plans.push({ mod, edits });
  }

  // [target, bytes, original, built]
  const outputs = [[g.poolT, g.poolOriginal, g.poolOriginal, false]];
  if (g.labelsT) outputs.push([g.labelsT, g.labelsOriginal, g.labelsOriginal, false], [g.manifestT, g.manifestOriginal, g.manifestOriginal, false]);

  const poolUsers = plans.filter((p) => p.edits['string-pool']);
  if (poolUsers.length) {
    progress(0.3, 'Editing the game text');
    const editor = poolEditor(g);
    for (const { mod, edits } of poolUsers) modStats[mod.id]['string-pool'] = (await edits['string-pool'](editor)) || null;
    if (editor.changes.size) {
      progress(0.5, 'Building the game text');
      const patched = pool.patch(g.poolPlain, g.info, editor.changes);
      mmap.encode(patched, g.poolSeed);
      outputs[0] = [g.poolT, patched, g.poolOriginal, true];
      log(`String pool: ${editor.changes.size} strings changed.`);
    }
  }

  const labelUsers = plans.filter((p) => p.edits['static-text-config']);
  if (labelUsers.length && !g.labelsT) warnings.push('The menu label file was not found; menu labels were not changed.');
  if (labelUsers.length && g.labelsT) {
    progress(0.7, 'Building the menu labels');
    try {
      const L = openLabels(g);
      const editor = labelsEditor(staticText.read(L.cab));
      for (const { mod, edits } of labelUsers) modStats[mod.id]['static-text-config'] = (await edits['static-text-config'](editor)) || null;
      if (editor.changes.size) {
        const built = rebuildLabels(g, L, editor.changes);
        log(`Menu labels: ${built.changed} labels changed${built.moved ? ' (the bundle moved to the end of its pack; its manifest entry was updated)' : ''}.`);
        outputs[1] = [g.labelsT, built.pack, g.labelsOriginal, true];
        if (built.manifest) outputs[2] = [g.manifestT, built.manifest, g.manifestOriginal, true];
      }
    } catch (e) {
      for (const { mod } of labelUsers) modStats[mod.id]['static-text-config'] = null;
      warnings.push(`Menu labels were left unchanged: ${e.message}`);
      log(`Menu labels were left unchanged: ${e.stack || e.message}`);
    }
  }

  progress(0.85, 'Writing the game files');
  for (const [target, data, original, built] of outputs) {
    originals.writeGameFile(target, data, log, gameDir);
    if (built) originals.recordBuilt(state, target, data, original);
    else delete state.files[target.file];
  }
  // Records of files that are no longer targets (renamed by a game update) are dropped:
  // the game no longer reads those files.
  for (const f of Object.keys(state.files)) if (!outputs.some(([t]) => t.file === f)) delete state.files[f];

  state.fingerprint = opts.fingerprint || null;
  state.gameDir = gameDir;
  state.builds = files.manifestBuilds(gameDir);
  state.stats = { warnings };
  state.mods = Object.fromEntries(opts.mods.map((m) => [m.id, { version: m.version, settings: m.settings, stats: modStats[m.id] }]));
  state.updated = new Date().toISOString();
  originals.saveState(dataDir, state);

  originals.deleteOldBackups({ dataDir, current: outputs.map(([t]) => t), state, log });
  progress(1, 'Done');
  return { warnings, mods: modStats };
}

/** The label pack (and, when the bundle had to move, the manifest) with the changed labels. */
function rebuildLabels(g, L, changes) {
  const { offset, size } = g.labelsT.slot;
  const written = staticText.write(L.cab, changes);
  const rebuilt = unitycn.build(L.bundle, L.cipher, [{ path: L.node.path, flags: L.node.flags, data: written.data }], L.payload);
  if (rebuilt.length <= size) {
    // Fits in its old place: zero the rest of the slot; the manifest stays as it is.
    const pack = Buffer.from(g.labelsOriginal);
    rebuilt.copy(pack, offset);
    pack.fill(0, offset + rebuilt.length, offset + size);
    return { pack, manifest: null, changed: written.changed, moved: false };
  }
  // Too large: add it at the end of the pack and point the manifest entry at it.
  const at = g.labelsOriginal.length;
  const pack = Buffer.concat([g.labelsOriginal, rebuilt]);
  const m = manifest.withBundle(g.m, g.labelsT.bundleId, { size: rebuilt.length, crc: crc32(rebuilt), offset: at }, pack.length, crc32(pack));
  return { pack, manifest: m, changed: written.changed, moved: true };
}

/**
 * True when the files the game reads are still the ones last built with this fingerprint
 * (cheap: compares manifests, sizes and modification times).
 */
function isCurrent({ gameDir, dataDir, fingerprint }) {
  const state = originals.loadState(dataDir);
  if (!fingerprint || state.fingerprint !== fingerprint || state.gameDir !== gameDir) return false;
  if (JSON.stringify(files.manifestBuilds(gameDir)) !== JSON.stringify(state.builds)) return false;
  for (const [file, rec] of Object.entries(state.files)) {
    let st;
    try {
      st = fs.statSync(file);
    } catch {
      return false;
    }
    if (st.size !== rec.size || st.mtimeMs !== rec.mtimeMs) return false;
  }
  return true;
}

/**
 * Read-only access to the game's original text, for maintainer tools:
 * { game, pool (editor), labels (editor or null) }. Uses saved originals when a build changed the files.
 */
async function readOriginalText({ gameDir, dataDir, log = () => {} }) {
  const state = originals.loadState(dataDir);
  const g = await openGame({ gameDir, dataDir, state, log });
  let labels = null;
  if (g.labelsT) labels = labelsEditor(staticText.read(openLabels(g).cab));
  return { game: gameContext(g), pool: poolEditor(g), labels };
}

module.exports = { EDITABLE, fingerprintOf, build, isCurrent, readOriginalText, restoreAll: originals.restoreAll, loadState: originals.loadState, ForeignFileError: originals.ForeignFileError };
