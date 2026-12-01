'use strict';
// Set-up, started by windows-install-azuprojp-mods.bat. It runs inside the launcher's own
// executable in Node.js mode (ELECTRON_RUN_AS_NODE), so nothing has to be installed.
//
// Steps (each one is printed as it happens):
//   1. wait until the launcher is closed
//   2. download the core and each mod's shell into the mod folder (signature checked; a mod's
//      other files download when it is turned on)
//   3. find the game folder
//   4. add the Mods button to the launcher: rename resources\app.asar to
//      resources\launcher.asar (unchanged) and add resources\app\ (a small entry point)
//   5. start the launcher
// This file is self-contained up to step 2; after that it uses the downloaded code.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const childProcess = require('child_process');
const readline = require('readline');

const LAUNCHER_EXE = 'AZUPRO_JP_Gamelauncher.exe';
const MARKER = 'luk-mods.json';
const ofs = process.versions.electron ? require('original-fs') : fs; // plain file access to .asar files

const say = (msg = '') => console.log(msg ? `  ${msg}` : '');
const step = (n, msg) => console.log(`\n  [${n}/5] ${msg}`);

function fail(msg, exitCode = 1) {
  const e = new Error(msg);
  e.exitCode = exitCode;
  throw e;
}

// One console reader for every question: closing it ends the console input for this process, so a
// second reader would get no answer (and the key pressed for it would reach the window's "Press any
// key" instead). doneAsking() closes it when the script has nothing more to ask.
// Lines that arrive while no question is waiting (typed ahead, or piped in) are kept for the next one.
let reader = null;
let inputEnded = false;
const typedAhead = [];

/** Ask in the console; `ifNoAnswer` is returned when there is no input to read. */
function ask(question, ifNoAnswer = '') {
  if (!reader && !inputEnded) {
    reader = readline.createInterface({ input: process.stdin, output: process.stdout });
    reader.on('line', (line) => typedAhead.push(line));
    reader.on('close', () => {
      inputEnded = true;
      reader = null;
    });
  }
  if (typedAhead.length) {
    const a = typedAhead.shift();
    console.log(`  ${question}${a}`);
    return Promise.resolve(a.trim());
  }
  if (!reader) {
    console.log(`  ${question}`);
    return Promise.resolve(ifNoAnswer);
  }
  const rl = reader;
  return new Promise((resolve) => {
    const onClose = () => {
      console.log('');
      resolve(ifNoAnswer);
    };
    rl.once('close', onClose);
    rl.question(`  ${question}`, (a) => {
      rl.removeListener('close', onClose);
      resolve(a.trim());
    });
  });
}

function doneAsking() {
  if (reader) reader.close();
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------- downloads (self-contained)

function get(url, redirects = 5) {
  return new Promise((resolve, reject) => {
    require('https')
      .get(url, { headers: { 'User-Agent': 'luk-mods' }, timeout: 30000 }, (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirects > 0) {
          res.resume();
          resolve(get(new URL(res.headers.location, url).href, redirects - 1));
          return;
        }
        if (res.statusCode !== 200) {
          res.resume();
          reject(new Error(`Download failed (HTTP ${res.statusCode}): ${url}`));
          return;
        }
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve(Buffer.concat(chunks)));
        res.on('error', reject);
      })
      .on('timeout', function () {
        this.destroy(new Error(`Download timed out: ${url}`));
      })
      .on('error', reject);
  });
}

function fetchRel(source, rel, bust) {
  if (!/^https?:\/\//i.test(source)) return Promise.resolve(fs.readFileSync(path.join(source, ...rel.split('/'))));
  return get(`${source.replace(/\/+$/, '')}/${rel.split('/').map(encodeURIComponent).join('/')}?v=${bust || Date.now().toString(36)}`);
}

const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');

// Same rules as core\system\mod-folder.js (this file cannot use it before it is downloaded).
const isScript = (rel) => !rel.includes('/') && /\.(bat|sh)$/i.test(rel);
// The shell (as isShellFile there): core, the scripts, and each mod's mod.json, entry file and
// "always" files. A mod's other files download when it is turned on.
function isShellFile(rel, modDir) {
  if (rel.startsWith('core/') || isScript(rel)) return true;
  const m = /^mods\/([^/]+)\/(.+)$/.exec(rel);
  if (!m) return false;
  if (m[2] === 'mod.json') return true;
  let meta = null;
  try {
    meta = JSON.parse(fs.readFileSync(path.join(modDir, 'mods', m[1], 'mod.json'), 'utf8'));
  } catch {}
  return !!meta && (m[2] === meta.entry || (meta.always || []).includes(m[2]));
}

// The signed release, checked like coresystemsigned-updates.js verifyRelease (this file cannot use
// it before it is downloaded): code with the publisher's key; translations with the publisher's key
// or a translator key from the release's verified core/config.json; else the older manifest.json.
const isTranslation = (rel) => rel.startsWith('mods/localization/translations/');
const signedBy = (body, sig, key) => crypto.verify(null, body, key, Buffer.from(sig.toString('utf8').trim(), 'base64'));

async function verifiedRelease(source, key, bust) {
  const read = (rel) => Promise.resolve().then(() => fetchRel(source, rel, bust));
  const [codeBody, codeSig] = await Promise.all([read('release/code.json').catch(() => null), read('release/code.sig').catch(() => null)]);
  if (!codeBody || !codeSig) {
    const [body, sig] = await Promise.all([read('release/manifest.json'), read('release/manifest.sig')]);
    if (!signedBy(body, sig, key)) fail('The release signature is not valid. Nothing was downloaded.');
    return JSON.parse(body.toString('utf8'));
  }
  if (!signedBy(codeBody, codeSig, key)) fail('The release signature (code) is not valid. Nothing was downloaded.');
  const code = JSON.parse(codeBody.toString('utf8'));
  if (code.format !== 2 || code.part !== 'code' || !code.files || Object.keys(code.files).some(isTranslation)) fail('Unsupported release manifest. Nothing was downloaded.');
  const cfgEntry = code.files['core/config.json'];
  const cfgBody = cfgEntry && (await read('core/config.json'));
  if (!cfgBody || sha256(cfgBody) !== cfgEntry.sha256) fail('core/config.json does not match the signed release. Nothing was downloaded.');
  const translators = (JSON.parse(cfgBody.toString('utf8')).translationKeys || []).filter((k) => k && k.key);
  const [trBody, trSig] = await Promise.all([read('release/translations.json'), read('release/translations.sig')]);
  let ok = signedBy(trBody, trSig, key);
  for (const k of translators) {
    if (ok) break;
    try {
      ok = signedBy(trBody, trSig, crypto.createPublicKey({ key: Buffer.from(k.key, 'base64'), format: 'der', type: 'spki' }));
    } catch {}
  }
  if (!ok) fail('The release signature (translations) is not valid. Nothing was downloaded.');
  const tr = JSON.parse(trBody.toString('utf8'));
  if (tr.format !== 2 || tr.part !== 'translations' || !tr.files || !Object.keys(tr.files).every(isTranslation)) fail('Unsupported release manifest. Nothing was downloaded.');
  return { format: 2, name: code.name, version: code.version, created: code.created > tr.created ? code.created : tr.created, files: { ...code.files, ...tr.files } };
}

function writeAtomic(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, file);
}

async function download(modDir, source) {
  // The publisher key: the one this folder was first set up with, if any (so a later download
  // can only come from the same publisher); otherwise the one published in the repository.
  const localConfig = path.join(modDir, 'core', 'config.json');
  const remoteConfig = JSON.parse((await fetchRel(source, 'core/config.json')).toString('utf8'));
  let publicKey = remoteConfig.publicKey;
  if (fs.existsSync(localConfig)) {
    const known = JSON.parse(fs.readFileSync(localConfig, 'utf8')).publicKey;
    if (known && known !== publicKey) {
      fail('The publisher key in the repository is different from the one this folder was set up with. Nothing was downloaded. If the publisher announced a new key, delete the "core" folder here and run this again.');
    }
    publicKey = known || publicKey;
  }
  if (!publicKey || /PASTE/.test(publicKey)) fail('This repository has no publisher key yet (core/config.json). Nothing was downloaded.');
  const key = crypto.createPublicKey({ key: Buffer.from(publicKey, 'base64'), format: 'der', type: 'spki' });
  const bust = Date.now().toString(36);
  const manifest = await verifiedRelease(source, key, bust);
  say(`Release ${manifest.version} (${manifest.created.slice(0, 10)}), signature OK.`);
  let fetched = 0;
  // two passes: a mod's entry and "always" files are known once its mod.json is here
  for (let pass = 0; pass < 2; pass++) {
    for (const rel of Object.keys(manifest.files).filter((r) => isShellFile(r, modDir))) {
      const entry = manifest.files[rel];
      const dest = path.join(modDir, ...rel.split('/'));
      try {
        if (fs.statSync(dest).size === entry.size && sha256(fs.readFileSync(dest)) === entry.sha256) continue;
      } catch {}
      let data = await fetchRel(source, rel, entry.sha256.slice(0, 12));
      if (sha256(data) !== entry.sha256) data = await fetchRel(source, rel, entry.sha256.slice(0, 12) + bust);
      if (sha256(data) !== entry.sha256) fail(`${rel} does not match the signed release. Nothing more was changed.`);
      writeAtomic(dest, data);
      fetched++;
    }
  }
  say(`${fetched ? `Downloaded ${fetched} file(s)` : 'Already up to date'} into ${modDir}`);
  return manifest;
}

// ---------------------------------------------------------------- launcher

function processes(image) {
  try {
    const out = childProcess.execFileSync('tasklist', ['/FI', `IMAGENAME eq ${image}`, '/NH', '/FO', 'CSV'], { encoding: 'utf8', windowsHide: true });
    return out
      .split(/\r?\n/)
      .map((l) => l.split('","'))
      .filter((c) => c.length > 1 && c[0].replace(/"/g, '').toLowerCase() === image.toLowerCase())
      .map((c) => Number(c[1]));
  } catch {
    return [];
  }
}

async function waitClosed(image, label) {
  if (process.env.LUKMODS_DEV_SKIP_PROCESS_CHECK) return; // development only
  let told = false;
  for (;;) {
    const others = processes(image).filter((pid) => pid !== process.pid && pid !== process.ppid);
    if (!others.length) return;
    if (!told) {
      say(`${label} is running. Please close it completely (also from the system tray).`);
      say('Waiting...');
      told = true;
    }
    await sleep(1500);
  }
}

/** package.json from inside an .asar archive, read with plain file access. */
function asarPackageJson(asar) {
  const fd = ofs.openSync(asar, 'r');
  try {
    const head = Buffer.alloc(16);
    ofs.readSync(fd, head, 0, 16, 0);
    const size = head.readUInt32LE(4);
    const hb = Buffer.alloc(size);
    ofs.readSync(fd, hb, 0, size, 8);
    const header = JSON.parse(hb.toString('utf8', 8, 8 + hb.readUInt32LE(4)));
    const entry = header.files['package.json'];
    const data = Buffer.alloc(Number(entry.size));
    ofs.readSync(fd, data, 0, data.length, 8 + size + Number(entry.offset));
    return JSON.parse(data.toString('utf8'));
  } finally {
    ofs.closeSync(fd);
  }
}

/** True when resources\app\ is these mods' entry point (its marker and our main.js), not a copy or another mod's. */
function isOurApp(app) {
  try {
    return ofs.existsSync(path.join(app, MARKER)) && fs.readFileSync(path.join(app, 'main.js'), 'utf8').includes('LUK.GG mods: launcher entry point');
  } catch {
    return false;
  }
}

/** A few words about another mod's resources\app\: its package.json name, and updater folders next to the launcher. */
function describeOtherApp(app, launcherDir) {
  const out = [];
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(app, 'package.json'), 'utf8'));
    if (pkg.name || pkg.productName) out.push(`its package.json says "${pkg.productName || pkg.name}"`);
  } catch {}
  try {
    const folders = fs.readdirSync(launcherDir).filter((n) => /updater|english|patch|mod/i.test(n) && fs.statSync(path.join(launcherDir, n)).isDirectory());
    if (folders.length) out.push(`next to the launcher: ${folders.join(', ')}`);
  } catch {}
  return out.length ? ` (${out.join('; ')})` : '';
}

/**
 * The launcher's own program archive, wherever a launcher mod left it: app.asar (a fresh or
 * updated launcher), launcher.asar (renamed by these mods or by another launcher mod), or another
 * .asar in resources\ that holds a package.json. Returns its path, or null.
 */
function findLauncherArchive(res) {
  for (const name of ['app.asar', 'launcher.asar']) if (ofs.existsSync(path.join(res, name))) return path.join(res, name);
  for (const name of ofs.readdirSync(res).filter((n) => /\.asar$/i.test(n))) {
    try {
      if (asarPackageJson(path.join(res, name)).main) return path.join(res, name);
    } catch {}
  }
  return null;
}

async function installEntryPoint(launcherDir, modDir) {
  const res = path.join(launcherDir, 'resources');
  const asar = path.join(res, 'app.asar');
  const moved = path.join(res, 'launcher.asar');
  const app = path.join(res, 'app');
  const marker = path.join(app, MARKER);
  if (ofs.existsSync(app) && !isOurApp(app) && ofs.existsSync(path.join(app, 'localization-mod.json'))) {
    fail(`${app} is from the older "localization_mod" version of this mod. Run uninstall-localization.bat in that folder first, then run this again.`);
  }
  if (ofs.existsSync(asar) && ofs.existsSync(moved)) {
    say('The launcher was updated since the mods were last set up; replacing the old launcher.asar with the new app.asar.');
    ofs.unlinkSync(moved);
  }
  // The launcher's own file first: without it, nothing else is changed.
  const archive = findLauncherArchive(res);
  if (!archive) {
    fail(
      `The launcher's own program file was not found in ${res} (resources\\app.asar, or launcher.asar when a launcher mod renamed it). ` +
        'Another launcher mod may have moved or removed it. Uninstall that mod with its own uninstaller, or reinstall the launcher, then run this again. Nothing was changed.',
    );
  }
  if (ofs.existsSync(app) && !isOurApp(app)) {
    // Another launcher mod (such as an English updater panel) uses resources\app\; only one can.
    // The question is asked by the .bat (this process, the launcher's GUI program, gets no console
    // input): exit code 6 makes it ask, and it runs this again with LUKMODS_REPLACE_OTHER_MOD=1.
    if (process.env.LUKMODS_REPLACE_OTHER_MOD !== '1') {
      say(`Another launcher mod is installed in ${app}${describeOtherApp(app, launcherDir)}.`);
      say('Only one launcher mod can be active. LUK.GG Mods can move it aside (nothing is deleted) and take its place.');
      fail('The other launcher mod is still in place; nothing was changed.', 6);
    }
    let aside = `${app}.other-mod-${new Date().toISOString().slice(0, 10)}`;
    if (ofs.existsSync(aside)) aside += `-${Date.now()}`;
    ofs.renameSync(app, aside);
    say(`Moved it to resources\\${path.basename(aside)}. To use it again, remove LUK.GG Mods and rename that folder back to "app".`);
  }
  if (archive !== moved) {
    say(`Renaming resources\\${path.basename(archive)} to resources\\launcher.asar (the file itself is not changed)`);
    ofs.renameSync(archive, moved);
  }
  const pkg = asarPackageJson(moved);
  fs.mkdirSync(app, { recursive: true });
  say(`Writing resources\\app\\main.js, package.json and ${MARKER}`);
  fs.copyFileSync(path.join(modDir, 'core', 'launcher', 'entry-point.js'), path.join(app, 'main.js'));
  // Same name and version as the launcher, so it keeps its settings and its own update check.
  fs.writeFileSync(path.join(app, 'package.json'), JSON.stringify({ ...pkg, main: 'main.js' }, null, 1));
  fs.writeFileSync(marker, JSON.stringify({ modDir, installed: new Date().toISOString(), launcherVersion: pkg.version }, null, 1));
  return pkg.version;
}

/** Start the launcher normally (Windows asks for administrator permission, as it always does). */
function startLauncher(launcherExe) {
  if (process.env.LUKMODS_DEV_NO_START) return; // development only
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (/^(ELECTRON_RUN_AS_NODE|__COMPAT_LAYER)$/i.test(k)) delete env[k];
  childProcess.spawn('cmd.exe', ['/d', '/s', '/c', `start "" "${launcherExe}"`], { detached: true, stdio: 'ignore', windowsVerbatimArguments: true, env }).unref();
}

const inside = (child, parent) => {
  const rel = path.relative(parent, child);
  return !rel.startsWith('..') && !path.isAbsolute(rel);
};

// ---------------------------------------------------------------- main

async function main({ modDir, source }) {
  modDir = path.resolve(modDir);
  const launcherExe = process.env.LUKMODS_LAUNCHER || process.execPath;
  const launcherDir = path.dirname(launcherExe);
  if (path.basename(launcherExe).toLowerCase() !== LAUNCHER_EXE.toLowerCase()) fail(`This must be run by ${LAUNCHER_EXE} (use windows-install-azuprojp-mods.bat).`);
  if (inside(modDir, launcherDir)) fail('The mod folder must be outside the launcher folder (a launcher update could delete it).');

  try {
    step(1, 'Checking that the launcher is closed');
    await waitClosed(LAUNCHER_EXE, 'The launcher');
    say('OK');

    step(2, `Downloading the mods from ${source}`);
    fs.mkdirSync(modDir, { recursive: true });
    await download(modDir, source);

    const folder = require(path.join(modDir, 'core', 'system', 'mod-folder.js'));
    const discover = require(path.join(modDir, 'core', 'system', 'find-launcher-and-game.js'));
    const files = require(path.join(modDir, 'core', 'game-files', 'locate-game-files.js'));
    folder.logLine(modDir, 'initialize', `Setting up from ${source} for ${launcherExe}`);

    step(3, 'Finding the game');
    const settings = folder.loadSettings(modDir);
    // Installed from somewhere other than GitHub (a project checkout): keep updating from there.
    if (process.env.LUKMODS_SOURCE) settings.source = process.env.LUKMODS_SOURCE;
    else delete settings.source;
    let gameDir = discover.findGameDir({ hint: settings.gameDir, launcherDir });
    if (gameDir && inside(modDir, gameDir)) fail('The mod folder must be outside the game folder (a game repair could delete it).');
    while (!gameDir) {
      say('The game folder was not found automatically.');
      const answer = (await ask('Paste the folder that contains AzurPromiliaJP.exe (or press Enter to skip): ')).replace(/^"|"$/g, '');
      if (!answer) {
        say('Skipped. The launcher will tell the mods where the game is the first time you start it.');
        break;
      }
      if (files.isGameDir(answer)) gameDir = answer;
    }
    if (gameDir) {
      say(gameDir);
      settings.gameDir = gameDir;
    }
    folder.saveSettings(modDir, settings);

    step(4, `Adding the Mods button to the launcher (${launcherDir})`);
    const version = await installEntryPoint(launcherDir, modDir);
    folder.logLine(modDir, 'initialize', `Launcher ${version} set up.`);

    step(5, 'Starting the launcher');
    startLauncher(launcherExe);
    say('The launcher is starting. Click Mods in the bottom-left corner to pick your mods.');
    say(`Everything the mods use is in ${modDir}`);
    say('If the Mods button disappears after a launcher update, run');
    say(`${path.join(modDir, 'windows-install-azuprojp-mods.bat')} again.`);
    console.log('\n  Done! You can close this window.');
  } catch (e) {
    if (e.code === 'EPERM' || e.code === 'EACCES' || e.code === 'EBUSY') {
      e.exitCode = 5;
      e.message = `Windows did not allow a change in ${e.path || 'the launcher folder'} (${e.code}).`;
    }
    throw e;
  } finally {
    doneAsking();
  }
}

module.exports = { main, verifiedRelease, processes, waitClosed, startLauncher, ask, doneAsking, say, sleep, MARKER };
