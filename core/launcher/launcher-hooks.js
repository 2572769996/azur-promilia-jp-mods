'use strict';
// The mods inside the official launcher (Electron main process).
//
// Loaded by resources\app\main.js (entry-point.js) before the launcher's own code. It:
//   - adds the Mods button and popup to the launcher window (mods-window.js, via page-bridge.js),
//   - checks for mod updates on start and every hour, and downloads them when the user clicks
//     Update (signature checked),
//   - builds the game files for the enabled mods in a worker thread,
//   - makes sure those files are current right before the launcher starts the game.
// Nothing here touches login, accounts or the launcher's own network traffic.
const fs = require('fs');
const path = require('path');
const childProcess = require('child_process');
const { Worker } = require('worker_threads');
const electron = require('electron');

const CORE = path.join(__dirname, '..');
const folder = require(path.join(CORE, 'system', 'mod-folder'));
const updates = require(path.join(CORE, 'system', 'signed-updates'));
const discover = require(path.join(CORE, 'system', 'find-launcher-and-game'));
const builder = require(path.join(CORE, 'game-files', 'build-game-files'));
const { isGameDir } = require(path.join(CORE, 'game-files', 'locate-game-files'));
const gameProcess = require('./game-process');

const GAME_EXE = 'AzurPromiliaJP.exe';
const STARTER = 'windows-install-azuprojp-mods.bat';
const REVERT = 'windows-remove-azuprojp-mods.bat';
const CHECK_EVERY_MS = 60 * 60 * 1000;

let modDir;
let dataDir;
let config;
let mods = [];
// activity / activityMod: what started the current (or last) work; see applyAll()
let status = { busy: false, phase: 'idle', text: '', frac: 0, error: null, warnings: [], activity: null, activityMod: null };
// files of the newest signed release that differ from this install
let available = { files: [], checked: null, error: null, version: null, held: null };
let needsRestart = false;
let lastManifest = null;
let gameLaunch;

const log = (msg) => folder.logLine(modDir, 'launcher', msg);
const settings = () => folder.loadSettings(modDir);
const saveSettings = (patch) => folder.saveSettings(modDir, { ...settings(), ...patch });

// ---------------------------------------------------------------- mods

/** Every mods\<id>\mod.json with its code. A mod that fails to load is left out (and logged). */
function loadMods() {
  const root = path.join(modDir, 'mods');
  const out = [];
  for (const id of fs.existsSync(root) ? fs.readdirSync(root).sort() : []) {
    const dir = path.join(root, id);
    const meta = folder.readJson(path.join(dir, 'mod.json'), null);
    if (!meta) continue;
    try {
      const entry = path.join(dir, meta.entry);
      out.push({ id: meta.id || id, meta, dir, entry, module: require(entry) });
    } catch (e) {
      log(`The mod ${id} could not be loaded: ${e.stack || e.message}`);
    }
  }
  return out;
}

function settingsOf(mod, s = settings()) {
  const values = {};
  for (const def of mod.meta.settings || []) values[def.key] = def.default;
  return { ...values, ...(s.mods[mod.id] || {}) };
}

function call(mod, fn, ...args) {
  try {
    return typeof mod.module[fn] === 'function' ? mod.module[fn](...args) : null;
  } catch (e) {
    log(`${mod.id}.${fn} failed: ${e.message}`);
    return null;
  }
}

// ---------------------------------------------------------------- status

function broadcast() {
  for (const w of electron.BrowserWindow.getAllWindows()) {
    try {
      w.webContents.send('lukmods:status', publicStatus());
    } catch {}
  }
}

function setStatus(patch) {
  status = { ...status, ...patch };
  broadcast();
}

function publicStatus() {
  const s = settings();
  const state = builder.loadState(dataDir);
  const list = mods.map((mod) => {
    const values = settingsOf(mod, s);
    const built = state.mods && state.mods[mod.id];
    const stats = built && JSON.stringify(built.settings) === JSON.stringify(values) ? built.stats : null;
    const ctx = { settings: values, stats, dir: mod.dir };
    return {
      id: mod.id,
      name: mod.meta.name || mod.id,
      description: mod.meta.description || '',
      version: mod.meta.version || null,
      settings: (mod.meta.settings || []).map((def) => ({ ...def, value: values[def.key], options: call(mod, 'options', def.key, ctx) || [] })),
      summary: call(mod, 'summary', ctx) || '',
      badge: call(mod, 'badge', ctx) || '',
    };
  });
  return {
    ...status,
    warnings: status.warnings.length ? status.warnings : (state.stats && state.stats.warnings) || [],
    mods: list,
    updates: { count: available.files.length, checked: available.checked, error: available.error, held: available.held },
    autoUpdate: s.autoUpdate !== false, // on unless the user turned it off
    closeLauncherAfterStart: s.closeLauncherAfterStart === true, // opt-in; no game rebuild
    needsRestart,
    gameDir: s.gameDir || null,
    modDir,
    starter: path.join(modDir, STARTER),
    version: config.version || null,
    links: safeLinks(),
  };
}

/** The website / Discord / GitHub addresses from core\config.json (only http(s) addresses). */
function safeLinks() {
  const out = {};
  for (const [name, url] of Object.entries(config.links || {})) if (/^https?:\/\/\S+$/i.test(url || '')) out[name] = url;
  return out;
}

// ---------------------------------------------------------------- game

function gameRunning() {
  if (process.env.LUKMODS_DEV_SKIP_PROCESS_CHECK) return false; // development only
  try {
    const out = childProcess.execFileSync('tasklist', ['/FI', `IMAGENAME eq ${GAME_EXE}`, '/NH', '/FO', 'CSV'], { encoding: 'utf8', windowsHide: true, timeout: 10000 });
    return out.toLowerCase().includes(GAME_EXE.toLowerCase());
  } catch {
    return false;
  }
}

function gameDir() {
  const s = settings();
  const dir = discover.findGameDir({ hint: s.gameDir, launcherDir: path.dirname(process.execPath) });
  if (dir && dir !== s.gameDir) saveSettings({ gameDir: dir });
  return dir;
}

// ---------------------------------------------------------------- updates

const source = () => updates.sourceOf(config, settings());

async function manifest() {
  lastManifest = await updates.fetchManifest(source(), config);
  return lastManifest;
}

/** A file only takes effect after a launcher restart when it is code the launcher has loaded. */
const needsRestartFor = (rel) => rel.startsWith('core/') || (rel.startsWith('mods/') && /\.(js|json)$/i.test(rel) && !/\/translations\//.test(rel));

/**
 * Compare this install with the newest signed release (nothing is downloaded): every file an
 * install always has, plus the mod files already downloaded here (e.g. the picked translation).
 */
async function checkForUpdates() {
  try {
    const m = await manifest();
    const held = updates.olderReleaseMessage(config.version, m.version);
    const files = [];
    for (const rel of held ? [] : Object.keys(m.files)) {
      const dest = folder.localPath(modDir, rel);
      if (!dest) continue;
      if (!folder.isInstalledByDefault(rel) && !fs.existsSync(dest)) continue;
      if (!updates.fileMatches(dest, m.files[rel])) files.push(rel);
    }
    available = { files, checked: new Date().toISOString(), error: null, version: m.version, held };
    if (held) log(held);
    if (files.length) log(`Updates available (release ${m.version}): ${files.join(', ')}`);
  } catch (e) {
    available = { files: [], checked: new Date().toISOString(), error: e.message, version: null, held: null };
    log(`Update check failed: ${e.message}`);
  }
  broadcast();
  return available;
}

/** Download the available updates, then rebuild the game files with them. */
function applyUpdates() {
  return exclusive(async () => {
    setStatus({ busy: true, error: null, warnings: [], phase: 'download', text: 'Downloading updates', frac: 0, activity: 'update', activityMod: null });
    try {
      const m = lastManifest || (await manifest());
      // Recheck here too: a manual IPC call or a stale update list must not downgrade code.
      const held = updates.olderReleaseMessage(config.version, m.version);
      if (held) throw new Error(held);
      const list = available.files.filter((rel) => m.files[rel]);
      let n = 0;
      for (const rel of list) {
        setStatus({ text: `Downloading updates (${n + 1}/${list.length})`, frac: n / list.length });
        if (await updates.sync(source(), m, rel, folder.localPath(modDir, rel))) log(`Updated ${rel}`);
        if (needsRestartFor(rel)) needsRestart = true;
        n++;
      }
      refreshEntryPoint();
      await buildNow({ online: false, reason: 'updates installed' });
      available = { ...available, files: [] };
      setStatus({ busy: false, phase: 'idle', text: '', frac: 1 });
    } catch (e) {
      log(`Updating failed: ${e.stack || e.message}`);
      setStatus({ busy: false, phase: 'error', error: e.message, text: '' });
      throw e;
    } finally {
      checkForUpdates().catch(() => {});
    }
  });
}

/** The launcher entry point is a copy of core\launcher\entry-point.js; keep it current. */
function refreshEntryPoint() {
  try {
    const from = path.join(CORE, 'launcher', 'entry-point.js');
    const to = path.join(process.resourcesPath, 'app', 'main.js');
    if (fs.readFileSync(from, 'utf8') !== fs.readFileSync(to, 'utf8')) {
      fs.copyFileSync(from, to);
      log('Updated the launcher entry point.');
    }
  } catch (e) {
    log(`Could not update the launcher entry point: ${e.message}`);
  }
}

/**
 * A file a mod asks for (mods\<id>\<rel>). A missing file is always downloaded; with `online`,
 * an existing one is also brought up to date. Returns { file, sha }.
 */
async function fetchModFile(mod, rel, { online, label }) {
  const repoRel = `mods/${mod.id}/${rel}`;
  const file = folder.localPath(modDir, repoRel);
  const name = label || rel;
  const missing = !fs.existsSync(file);
  if (missing || online) {
    try {
      const m = lastManifest || (await manifest());
      setStatus({ phase: 'download', text: `Checking ${name}`, frac: 0 });
      const changed = await updates.sync(source(), m, repoRel, file, (got, total) =>
        setStatus({ phase: 'download', text: `Downloading ${name}`, frac: total ? got / total : 0 }),
      );
      if (changed) log(`Downloaded ${repoRel}`);
    } catch (e) {
      if (missing) throw e;
      log(`Could not check for a newer ${repoRel} (${e.message}); using the copy already downloaded.`);
    }
  }
  return { file, sha: updates.sha256(fs.readFileSync(file)) };
}

// ---------------------------------------------------------------- building

function runWorker(data) {
  return new Promise((resolve, reject) => {
    const w = new Worker(path.join(CORE, 'game-files', 'build-worker.js'), { workerData: data });
    w.on('message', (m) => {
      if (m.log) log(m.log);
      if (m.progress) setStatus({ phase: 'build', text: m.progress.text, frac: m.progress.frac });
      if (m.done) resolve(m.done);
      if (m.error) reject(Object.assign(new Error(m.error), { foreign: m.foreign }));
    });
    w.on('error', reject);
    w.on('exit', (code) => code && reject(new Error(`The build stopped unexpectedly (${code}).`)));
  });
}

let queue = Promise.resolve();
function exclusive(fn) {
  const run = queue.then(fn, fn);
  queue = run.catch(() => {});
  return run;
}

/**
 * Make the game files match the enabled mods (call inside exclusive()). `change`
 * ({ modId, key, value }) is a setting the user just picked; it is saved once the build succeeded.
 */
async function buildNow({ online = false, reason = '', change = null } = {}) {
  const s = settings();
  if (change) s.mods[change.modId] = { ...(s.mods[change.modId] || {}), [change.key]: change.value };
  const list = [];
  for (const mod of mods) {
    const values = settingsOf(mod, s);
    const prep = (await mod.module.prepare({ settings: values, dir: mod.dir, fetch: (rel, o = {}) => fetchModFile(mod, rel, { online, ...o }), log })) || {};
    list.push({ id: mod.id, version: mod.meta.version || null, settings: values, inputs: prep.inputs || null, fingerprint: prep.fingerprint || null, entry: mod.entry });
  }
  const nothingToDo = list.every((m) => !m.fingerprint) && !Object.keys(builder.loadState(dataDir).files).length;
  if (!nothingToDo) {
    const dir = gameDir();
    if (!dir) throw new Error('The game folder was not found. Install the game with this launcher first.');
    const fingerprint = builder.fingerprintOf(config.version || null, list);
    if (builder.isCurrent({ gameDir: dir, dataDir, fingerprint })) {
      log(`The game files are already up to date${reason ? ` (${reason})` : ''}.`);
    } else {
      if (gameRunning()) throw new Error('Close the game first. Its files cannot be changed while it is running.');
      log(`Building the game files${reason ? ` (${reason})` : ''}: ${list.map((m) => `${m.id} ${JSON.stringify(m.settings)}`).join(', ')}`);
      const result = await runWorker({ op: 'build', gameDir: dir, dataDir, fingerprint, mods: list });
      setStatus({ warnings: result.warnings || [] });
    }
  }
  if (change) folder.saveSettings(modDir, { ...settings(), mods: s.mods });
}

/**
 * `activity` tells the page what started the work, so it can show progress there:
 * 'setting' (on that mod's row; `activityMod`), 'update' (under the update buttons) or
 * 'background' (launcher start or game start: on the line above the game version).
 */
function applyAll(opts = {}) {
  const activity = opts.change ? 'setting' : 'background';
  const activityMod = opts.change ? opts.change.modId : null;
  return exclusive(async () => {
    setStatus({ busy: true, error: null, warnings: [], phase: 'start', text: 'Starting', frac: 0, activity, activityMod });
    try {
      await buildNow(opts);
      setStatus({ busy: false, phase: 'idle', text: '', frac: 1 });
      return publicStatus();
    } catch (e) {
      log(`Failed: ${e.stack || e.message}`);
      setStatus({ busy: false, phase: 'error', error: e.message, text: '' });
      throw e;
    }
  });
}

/** Before the launcher starts the game: rebuild if a game update replaced the files. */
async function beforeGameStart(dataPath) {
  // The launcher passes the game folder it is about to start; that is the most reliable source.
  if (dataPath && dataPath !== settings().gameDir && isGameDir(dataPath)) saveSettings({ gameDir: dataPath });
  try {
    await applyAll({ reason: 'game start' });
    return true;
  } catch (e) {
    log(`Starting the game without rebuilding: ${e.message}`);
    return false;
  }
}

// ---------------------------------------------------------------- revert all, restart

function revertAll() {
  const bat = path.join(modDir, REVERT);
  if (!fs.existsSync(bat)) throw new Error(`${REVERT} is missing from ${modDir}.`);
  log('Remove all mods requested from the launcher.');
  // A new console window, so the script can show what it does after the launcher closes.
  const child = childProcess.spawn('cmd.exe', ['/d', '/s', '/c', `start "LUK.GG mods" "${bat}" /fromlauncher ${process.pid}`], {
    detached: true,
    stdio: 'ignore',
    windowsVerbatimArguments: true,
    cwd: modDir,
  });
  child.unref();
  setTimeout(() => electron.app.quit(), 500);
}

function restartLauncher() {
  log('Restarting the launcher to load the updated mods.');
  electron.app.relaunch();
  electron.app.exit(0);
}

// ---------------------------------------------------------------- wiring

function hookGameStart() {
  const original = electron.ipcMain.handle.bind(electron.ipcMain);
  electron.ipcMain.handle = (channel, listener) => {
    if (channel !== 'handle-game-start') return original(channel, listener);
    return original(channel, async (event, data, ...rest) => {
      const modsReady = await beforeGameStart(data && data.path);
      const launch = await gameLaunch.run(data, () => listener(event, data, ...rest));
      if (modsReady) gameProcess.closeAfterStart(launch, {
        app: electron.app,
        enabled: () => settings().closeLauncherAfterStart === true,
        gameRunning,
        log,
      });
      return launch.result;
    });
  };
}

function registerIpc() {
  const handle = (ch, fn) => electron.ipcMain.handle(ch, async (_e, ...args) => fn(...args));
  handle('lukmods:get-status', () => publicStatus());
  handle('lukmods:set-setting', (modId, key, value) => applyAll({ change: { modId, key, value }, reason: 'setting changed' }));
  handle('lukmods:check-updates', async () => {
    await checkForUpdates();
    return publicStatus();
  });
  handle('lukmods:apply-updates', async () => {
    await applyUpdates();
    return publicStatus();
  });
  handle('lukmods:set-auto-update', (on) => {
    saveSettings({ autoUpdate: Boolean(on) });
    log(`Auto-update ${on ? 'on' : 'off'}.`);
    broadcast();
    return publicStatus();
  });
  handle('lukmods:set-close-launcher-after-start', (on) => {
    if (typeof on !== 'boolean') throw new Error('The close-launcher preference must be a boolean.');
    saveSettings({ closeLauncherAfterStart: on });
    log(`Close launcher after game start ${on ? 'on' : 'off'}.`);
    broadcast();
    return publicStatus();
  });
  handle('lukmods:restart', () => restartLauncher());
  handle('lukmods:open-folder', () => electron.shell.openPath(modDir));
  handle('lukmods:open-link', (name) => {
    const url = safeLinks()[name];
    if (url) electron.shell.openExternal(url);
  });
  handle('lukmods:revert-all', () => revertAll());
}

function injectWindow(win) {
  const code = fs.readFileSync(path.join(__dirname, 'mods-window.js'), 'utf8');
  win.webContents.on('dom-ready', () => {
    if (!/renderer[\\/]main[\\/]index\.html/.test(win.webContents.getURL())) return;
    win.webContents.executeJavaScript(code).catch((e) => log(`The Mods button could not be added: ${e.message}`));
  });
}

/**
 * On launcher start: make the game files current, then check for updates. With Auto-update on (the default),
 * found updates are installed right away (code updates then ask for a launcher restart);
 * otherwise the Mods button says "Updates available". Later checks (hourly) only notify.
 */
async function startupCheck() {
  try {
    await applyAll({ reason: 'launcher start' });
  } catch {}
  await checkForUpdates();
  if (settings().autoUpdate !== false && available.files.length) {
    log('Auto-update: installing the available updates.');
    try {
      await applyUpdates();
    } catch {}
  }
  setInterval(() => checkForUpdates(), CHECK_EVERY_MS).unref();
}

function init(opts) {
  modDir = opts.modDir;
  dataDir = folder.dataDir(modDir);
  config = folder.readJson(path.join(CORE, 'config.json'), {});
  mods = loadMods();
  gameLaunch = gameProcess.install({ childProcess, shell: electron.shell, log });
  log(`Loaded core ${config.version || '?'} with ${mods.map((m) => `${m.id} ${m.meta.version || ''}`.trim()).join(', ') || 'no mods'} (Electron ${process.versions.electron}, launcher ${electron.app.getVersion()}).`);
  hookGameStart();
  electron.app.on('ready', () => {
    try {
      const s = electron.session.defaultSession;
      s.setPreloads([...s.getPreloads(), path.join(__dirname, 'page-bridge.js')]);
    } catch (e) {
      log(`The page bridge could not be added: ${e.message}`);
    }
    registerIpc();
    setTimeout(startupCheck, 4000);
  });
  electron.app.on('browser-window-created', (_e, win) => injectWindow(win));
}

module.exports = { init };
