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
//   'camera-config'      default_package: the camera prefabs (fade fields and the pitch clamp)
//   'dll-loader-config'  default_package: the hotfix trigger on the world camera's camera-live
//                        event; the hotfix package itself is written by dll-package.js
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
const cameraConfig = require('../formats/camera-config');
const dllLoader = require('../formats/dll-loader-config');
const hudConfig = require('../formats/hud-controls-config');
const dllPackage = require('./dll-package');
const manifest = require('../formats/yooasset-manifest');
const { crc32 } = require('../formats/crc32');
const files = require('./locate-game-files');
const originals = require('./originals-and-backups');

const EDITABLE = ['string-pool', 'static-text-config', 'camera-config', 'dll-loader-config', 'hud-controls-config'];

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
  return openBundle(g.labelsT, g.labelsOriginal);
}

function openBundle(target, original) {
  const { offset, size } = target.slot;
  const bundle = unitycn.parse(original.subarray(offset, offset + size));
  const cipher = unitycn.makeCipher(bundle.cnBlob);
  const payload = unitycn.payload(bundle, cipher);
  if (bundle.nodes.length !== 1) throw new Error('unexpected bundle layout');
  const node = bundle.nodes[0];
  return { bundle, cipher, payload, node, cab: payload.subarray(node.offset, node.offset + node.size) };
}

/** Every camera prefab's pack target, keyed by its asset file name (the mod-facing camera name). */
function cameraTargets(g) {
  if (!g.m) throw new Error('The game has no default_package manifest; this game build is not supported by the camera mod.');
  const out = [];
  for (const asset of files.CAMERA_ASSETS) {
    const key = path.basename(asset);
    const id = pool.find(g.poolPlain, g.info, asset);
    if (id <= 0) throw new Error(`The camera prefab ${key} was not found; this game build is not supported by the camera mod.`);
    out.push({ key, ...originals.packTarget(files.findCamera(g.gameDir, id, g.m, key)) });
  }
  return out;
}

/** Every key-hint prefab's pack target, keyed by its asset file name. */
function hudTargets(g) {
  if (!g.m) throw new Error('The game has no default_package manifest; this game build is not supported by the DLL mod.');
  const out = [];
  for (const asset of files.HUD_ASSETS) {
    const key = path.basename(asset);
    const id = pool.find(g.poolPlain, g.info, asset);
    if (id <= 0) throw new Error(`The key-hint prefab ${key} was not found; this game build is not supported by the DLL mod.`);
    out.push({ key, ...originals.packTarget(files.findHud(g.gameDir, id, g.m, key)) });
  }
  return out;
}

/** The camera packs and their originals (shared with the labels when both are in one pack). */
async function openCameras(g, { dataDir, state, log }) {
  const shared = new Map();
  if (g.labelsT) shared.set(g.labelsT.file, g.labelsOriginal);
  const out = [];
  for (const target of cameraTargets(g)) {
    let original = shared.get(target.file);
    if (!original) {
      original = await originals.originalOf(target, dataDir, state, log);
      shared.set(target.file, original);
    }
    out.push({ key: target.key, target, original });
  }
  return out;
}

/** The key-hint packs and their originals. */
async function openHuds(g, { dataDir, state, log }) {
  const out = [];
  for (const target of hudTargets(g)) {
    const original = await originals.originalOf(target, dataDir, state, log);
    out.push({ key: target.key, target, original });
  }
  return out;
}

/** True when a camera pack is neither the game's original nor a file the mods built (e.g. after an in-game update). */
function cameraPacksDamaged(g, state) {
  try {
    for (const target of cameraTargets(g)) {
      if (!fs.existsSync(target.file)) continue;
      const buf = fs.readFileSync(target.file);
      const rec = state.files[target.file];
      if (!target.isOriginal(buf) && !(rec && rec.builtSha === files.sha256(buf))) return true;
    }
  } catch {
    return false;
  }
  return false;
}

/** True when a key-hint pack is neither the game's original nor a file the mods built. */
function hudPacksDamaged(g, state) {
  try {
    for (const target of hudTargets(g)) {
      if (!fs.existsSync(target.file)) continue;
      const buf = fs.readFileSync(target.file);
      const rec = state.files[target.file];
      if (!target.isOriginal(buf) && !(rec && rec.builtSha === files.sha256(buf))) return true;
    }
  } catch {
    return false;
  }
  return false;
}

/**
 * Put a rebuilt bundle into its pack (the pack as edited so far, so two mods can share one pack):
 * in its old place when it fits (the rest of the slot zeroed), else at the end of the pack. The
 * bundle's and pack's size/CRC in the manifest are updated to match.
 */
function replaceBundle(manifestTarget, outputs, target, rebuilt) {
  const packOutput = outputs.find(([t]) => t.file === target.file);
  const manifestOutput = outputs.find(([t]) => t.file === manifestTarget.file);
  if (!packOutput || !manifestOutput) throw new Error('Missing bundle output target.');
  const current = packOutput[1];
  const moved = rebuilt.length > target.slot.size;
  const offset = moved ? current.length : target.slot.offset;
  let pack;
  if (moved) {
    pack = Buffer.concat([current, rebuilt]);
  } else {
    pack = Buffer.from(current);
    rebuilt.copy(pack, offset);
    pack.fill(0, offset + rebuilt.length, offset + target.slot.size);
  }
  const m = manifest.parse(manifestOutput[1]);
  manifestOutput[1] = manifest.withBundle(m, target.bundleId, { size: rebuilt.length, crc: crc32(rebuilt), offset }, pack.length, crc32(pack));
  manifestOutput[3] = true;
  packOutput[1] = pack;
  packOutput[3] = true;
  return { moved };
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

/** Where a field path lives in one camera's parsed prefab: { value, group, which?, name }. */
function cameraFieldOf(parsed, key, path) {
  if (path === 'm_VerticalAxis.m_MinValue' || path === 'm_VerticalAxis.m_MaxValue') {
    const which = path.endsWith('MinValue') ? 'min' : 'max';
    if (!parsed.axis || !parsed.axis[which]) throw new Error(`The ${key} camera has no vertical axis config (m_VerticalAxis).`);
    return { value: parsed.axis[which].value, group: 'axis', which, name: which === 'min' ? 'm_MinValue' : 'm_MaxValue' };
  }
  if (!parsed.fade) throw new Error(`The ${key} camera has no fade controller.`);
  const field = parsed.fade[path];
  if (!field) throw new Error(`The ${key} camera's fade controller has no float field "${path}".`);
  return { value: field.value, group: 'fade', name: path };
}

/**
 * Camera editor, one entry per camera prefab. Each camera exposes
 *   get(path)        the current value
 *   set(path, value)  ask for a change (validated, written when the build commits)
 * where path is a fade field ('void_start_angle' ...) or the pitch clamp
 * ('m_VerticalAxis.m_MinValue' / 'm_VerticalAxis.m_MaxValue').
 */
function cameraEditor(cameras) {
  const list = {};
  for (const c of cameras) {
    const B = openBundle(c.target, c.original);
    const parsed = cameraConfig.read(B.cab);
    c.bundle = B.bundle;
    c.cipher = B.cipher;
    c.payload = B.payload;
    c.node = B.node;
    c.cab = B.cab;
    const changes = {};
    c.changes = changes;
    list[c.key] = {
      get: (path) => {
        const f = cameraFieldOf(parsed, c.key, path);
        const pendingValue = changes.axis && f.group === 'axis' ? changes.axis[f.which] : changes.fade && f.group === 'fade' ? changes.fade[f.name] : undefined;
        return pendingValue !== undefined ? pendingValue : f.value;
      },
      set: (path, value) => {
        const f = cameraFieldOf(parsed, c.key, path);
        cameraConfig.checkValue(f.name, value);
        if (f.group === 'axis') (changes.axis = changes.axis || {})[f.which] = value;
        else (changes.fade = changes.fade || {})[f.name] = value;
      },
    };
  }
  return { cameras: list };
}

/**
 * DLL loader editor: `patch(key)` asks for the hotfix trigger on one camera prefab (the event
 * fires on the world camera, each world entry). The patch itself is applied with the camera
 * edits in the rebuild below.
 */
function dllLoaderEditor(cameras) {
  return {
    patch: (key) => {
      const c = cameras.find((x) => x.key === key);
      if (!c) throw new Error(`Unknown camera "${key}".`);
      c.dllPatch = true;
      return { camera: key };
    },
  };
}

/**
 * HUD controls editor: `patch()` asks for every key-hint prefab's graphics to be hidden.
 * The asset list is fixed (core/game-files/locate-game-files.js: HUD_ASSETS), so there are
 * no arguments to get wrong; the patch is applied in the rebuild below.
 */
function hudEditor() {
  return {
    asked: false,
    patch() {
      this.asked = true;
      return { hidden: true };
    },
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

  // The camera packs take part when a mod edits them (camera fields or the DLL loader's hook),
  // when a mod edited them last time (so switching the mod off restores them), or when one is
  // damaged (so Japanese / Remove all mods restore it). The key-hint packs follow the same
  // rule for the Hide HUD controls patch.
  const cameraUsers = plans.filter((p) => p.edits['camera-config'] || p.edits['dll-loader-config']);
  const hadCamera = Object.values(state.mods || {}).some((m) => m.stats && (m.stats['camera-config'] || m.stats['dll-loader-config'])) ||
    Object.values(state.files).some((r) => r.role === 'camera');
  let cameras = null;
  if (cameraUsers.length || hadCamera || cameraPacksDamaged(g, state)) {
    progress(0.75, 'Reading the cameras');
    cameras = await openCameras(g, { dataDir, state, log });
    for (const c of cameras) {
      if (!outputs.some(([t]) => t.file === c.target.file)) outputs.push([c.target, c.original, c.original, false]);
    }
    if (!outputs.some(([t]) => t.file === g.manifestT.file)) outputs.push([g.manifestT, g.manifestOriginal, g.manifestOriginal, false]);
  }

  const hudUsers = plans.filter((p) => p.edits['hud-controls-config']);
  const hadHud = Object.values(state.mods || {}).some((m) => m.stats && m.stats['hud-controls-config']) ||
    Object.values(state.files).some((r) => r.role === 'hud');
  let huds = null;
  if (hudUsers.length || hadHud || hudPacksDamaged(g, state)) {
    progress(0.78, 'Reading the key hints');
    huds = await openHuds(g, { dataDir, state, log });
    for (const h of huds) {
      if (!outputs.some(([t]) => t.file === h.target.file)) outputs.push([h.target, h.original, h.original, false]);
    }
    if (!outputs.some(([t]) => t.file === g.manifestT.file)) outputs.push([g.manifestT, g.manifestOriginal, g.manifestOriginal, false]);
  }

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
        const built = rebuildLabels(L, editor.changes);
        const placed = replaceBundle(g.manifestT, outputs, g.labelsT, built.bundle);
        log(`Menu labels: ${built.changed} labels changed${placed.moved ? ' (the bundle moved to the end of its pack; its manifest entry was updated)' : ''}.`);
      }
    } catch (e) {
      for (const { mod } of labelUsers) modStats[mod.id]['static-text-config'] = null;
      warnings.push(`Menu labels were left unchanged: ${e.message}`);
      log(`Menu labels were left unchanged: ${e.stack || e.message}`);
    }
  }

  if (cameras && cameraUsers.length) {
    progress(0.8, 'Building the cameras');
    const editor = cameraEditor(cameras);
    const dllEditor = dllLoaderEditor(cameras);
    for (const { mod, edits } of cameraUsers) {
      if (edits['camera-config']) modStats[mod.id]['camera-config'] = (await edits['camera-config'](editor)) || null;
      if (edits['dll-loader-config']) modStats[mod.id]['dll-loader-config'] = (await edits['dll-loader-config'](dllEditor)) || null;
    }
    for (const c of cameras) {
      const changed = [];
      let data = c.cab;
      if (c.changes && (c.changes.fade || c.changes.axis)) {
        const patched = cameraConfig.write(c.cab, c.changes);
        if (patched.changed) {
          data = patched.data;
          changed.push(...patched.edits.filter((e) => e.before !== e.after).map((e) => `${e.path} ${e.before} -> ${e.after}`));
        }
      }
      if (c.dllPatch) {
        data = dllLoader.patch(data);
        changed.push('camera-live hotfix trigger');
      }
      if (data === c.cab) continue;
      const rebuilt = unitycn.build(c.bundle, c.cipher, [{ path: c.node.path, flags: c.node.flags, data }], c.payload);
      replaceBundle(g.manifestT, outputs, c.target, rebuilt);
      log(`${c.key} camera: ${changed.join(', ')}.`);
    }
  }

  if (huds && hudUsers.length) {
    progress(0.82, 'Building the key hints');
    const editor = hudEditor();
    for (const { mod, edits } of hudUsers) {
      if (edits['hud-controls-config']) modStats[mod.id]['hud-controls-config'] = (await edits['hud-controls-config'](editor)) || null;
    }
    if (editor.asked) {
      for (const h of huds) {
        const open = openBundle(h.target, h.original);
        const patched = hudConfig.write(open.cab);
        const rebuilt = unitycn.build(open.bundle, open.cipher, [{ path: open.node.path, flags: open.node.flags, data: patched.data }], open.payload);
        replaceBundle(g.manifestT, outputs, h.target, rebuilt);
        log(`${h.key}: ${patched.edits.length} key-hint edit(s) hidden.`);
      }
    }
  }

  // The hotfix package is written before the game files: if it fails, the data hook that loads
  // it is never written either. (A package without the hook is inert; a hook without a package
  // would make the game's loader fail on every camera-live event.) Its luk-mods.ini comes from
  // the DLL mod's features({ settings }) — { <ini line>: boolean }, what the DLL body switches
  // on. A missing hook means the mod folder is out of date with this core: fail loudly instead
  // of silently shipping a package whose every feature is off.
  const dllPlan = plans.find((p) => p.edits['dll-loader-config']);
  if (dllPlan) {
    if (typeof dllPlan.mod.module.features !== 'function') {
      throw new Error('The DLL mod\'s code is out of date (its features hook is missing). Update the mods (run windows-install-azuprojp-mods.bat again), then start the game.');
    }
    const features = dllPlan.mod.module.features({ settings: dllPlan.mod.settings }) || {};
    state.dllPackage = dllPackage.deploy({ gameDir, dataDir, features, log });
  }

  progress(0.85, 'Writing the game files');
  for (const [target, data, original, built] of outputs) {
    originals.writeGameFile(target, data, log, gameDir);
    if (built) originals.recordBuilt(state, target, data, original);
    else delete state.files[target.file];
  }
  // The other way round for taking the package out: the game files are already the originals
  // again, so a failure here cannot leave the hook pointing at a half-removed package.
  if (!dllPlan && state.dllPackage) dllPackage.remove({ dataDir, state, log });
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

/** The rebuilt label bundle; replaceBundle() puts it into its pack. */
function rebuildLabels(L, changes) {
  const written = staticText.write(L.cab, changes);
  const rebuilt = unitycn.build(L.bundle, L.cipher, [{ path: L.node.path, flags: L.node.flags, data: written.data }], L.payload);
  return { bundle: rebuilt, changed: written.changed };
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
  // the hotfix package is part of what a build wrote (deleting it, or shipping a new DLL, redoes it)
  if (state.dllPackage && !dllPackage.isCurrent({ state })) return false;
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
