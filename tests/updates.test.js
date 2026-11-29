'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm'), os = require('node:os');
const { createRequire } = require('node:module');
const signed = require('../core/system/signed-updates');
const hooksFile = path.resolve(__dirname, '../core/launcher/launcher-hooks.js');

test('release versions use numeric SemVer precedence and reject unknown versions', () => {
  for (const [a,b] of [['0.2.0','0.3.0'],['0.9.0','0.10.0'],['1.0.0-alpha','1.0.0-alpha.1'],['1.0.0-alpha.1','1.0.0-alpha.beta'],['1.0.0-beta.2','1.0.0-beta.11'],['1.0.0-rc.1','1.0.0'],['999999999999999999999.0.0','1000000000000000000000.0.0']]) {
    assert.equal(signed.compareVersions(a,b),-1); assert.equal(signed.compareVersions(b,a),1);
  }
  assert.equal(signed.compareVersions('0.3.0+local','0.3.0+release'),0);
  for (const v of [undefined,null,'','0.3','v0.3.0','01.0.0','0.3.0-01']) assert.throws(() => signed.compareVersions(v,'0.3.0'),/Invalid release version/);
});

// Exercise the launcher's real IPC handlers and startup callback in a small Electron
// host. No installed launcher/game is started, and no network operation is needed.
function host(t, offered = '0.2.0') {
  const base = path.resolve(process.env.LUKMODS_TEST_TEMP || os.tmpdir());
  fs.mkdirSync(base,{recursive:true});
  const modDir = fs.mkdtempSync(path.join(base,'lukmods-updates-'));
  t.after(() => {
    assert(path.resolve(modDir).startsWith(base + path.sep));
    fs.rmSync(modDir,{recursive:true,force:true});
  });
  fs.mkdirSync(path.join(modDir,'data'));
  fs.writeFileSync(path.join(modDir,'data/settings.json'), JSON.stringify({mods:{},autoUpdate:true}));
  const ipc = new Map(), events = new Map(), timers = [], synced = [];
  const release = {format:1,version:offered,files:{'core/config.json':{sha256:'fixture',size:1}}};
  let fetchError = null;
  const updates = {...signed, async fetchManifest() { if (fetchError) throw fetchError; return release; },fileMatches() { return false; },async sync(_s,_m,rel) { synced.push(rel); return true; }};
  const electron = {
    app:{on(name,fn) { events.set(name,fn); },getVersion() { return 'fixture'; }},
    ipcMain:{handle(name,fn) { ipc.set(name,fn); }},
    BrowserWindow:{getAllWindows() { return []; }},
    shell:{openPath() { throw Error('Unexpected process launch'); }},
    session:{defaultSession:{getPreloads() { return []; },setPreloads() {}}},
  };
  const nativeRequire = createRequire(hooksFile);
  const req = (id) => {
    if (id === 'electron') return electron;
    if (id === 'child_process') return {spawn() { throw Error('Unexpected spawn'); },execFile() { throw Error('Unexpected exec'); }};
    if (id.endsWith(path.join('system','signed-updates'))) return updates;
    return nativeRequire(id);
  };
  const module = {exports:{}};
  const timer = (fn,ms) => { const timer = {fn,ms,unref() {}}; timers.push(timer); return timer; };
  vm.runInNewContext(fs.readFileSync(hooksFile,'utf8'), {require:req,module,__dirname:path.dirname(hooksFile),process,setTimeout:timer,setInterval:timer,console,Buffer}, {filename:hooksFile});
  module.exports.init({modDir}); events.get('ready')();
  const call = (name,...args) => ipc.get('lukmods:' + name)(null,...args);
  return {call,release,synced,timers,failFetch() { fetchError = Error('Invalid signature fixture'); }};
}

test('an older signed release is neither offered nor installed by manual IPC', async t => {
  const h = host(t);
  const status = await h.call('check-updates');
  assert.equal(status.version,'0.3.0'); assert.equal(status.updates.count,0);
  assert.match(status.updates.held,/Keeping installed v0\.3\.0/);
  await assert.rejects(h.call('apply-updates'),/signed release v0\.2\.0 is older/);
  assert.deepEqual(h.synced,[]);
});

test('automatic startup cannot downgrade the local test build', async t => {
  const h = host(t);
  await h.timers.find(x => x.ms === 4000).fn();
  assert.deepEqual(h.synced,[]);
  assert.equal((await h.call('get-status')).updates.count,0);
});

test('the install path rechecks a cached update list before writing any file', async t => {
  const h = host(t,'0.4.0');
  assert.equal((await h.call('check-updates')).updates.count,1);
  h.release.version = '0.2.0';
  await assert.rejects(h.call('apply-updates'),/signed release v0\.2\.0 is older/);
  assert.deepEqual(h.synced,[]);
});

test('same-version and newer signed updates remain available and installable', async t => {
  for (const version of ['0.3.0','0.4.0']) {
    const h = host(t,version);
    assert.equal((await h.call('check-updates')).updates.count,1);
    await h.call('apply-updates');
    assert.deepEqual(h.synced,['core/config.json']);
  }
});

test('a failed update check clears a stale offer instead of retaining installable files', async t => {
  const h = host(t,'0.4.0');
  assert.equal((await h.call('check-updates')).updates.count,1);
  h.failFetch();
  const status = await h.call('check-updates');
  assert.equal(status.updates.count,0); assert.match(status.updates.error,/Invalid signature fixture/);
  await h.call('apply-updates');
  assert.deepEqual(h.synced,[]);
});
