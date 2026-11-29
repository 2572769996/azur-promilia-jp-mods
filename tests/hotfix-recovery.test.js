'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const { manifestWithTwoBundles } = require('./fixtures');
const manifest = require('../core/formats/yooasset-manifest');
const files = require('../core/game-files/locate-game-files');
const { crc32 } = require('../core/formats/crc32');
const recovery = require('../core/game-files/hotfix-recovery');

function catalog(build, name, bytes) {
  let m = manifest.parse(manifestWithTwoBundles());
  m.buf.writeBigUInt64LE(BigInt(name), m.packs.offset + 16);
  const at = m.buf.indexOf(Buffer.from([1,0,49]), m.buf.indexOf('default_package'));
  assert(at > 0); m.buf[at + 2] = build.charCodeAt(0);
  m = manifest.parse(m.buf);
  for (let i = 0; i < 2; i++) m = manifest.parse(manifest.withBundle(m,i,{size:4,crc:crc32(bytes.subarray(i*4,i*4+4)),offset:i*4},bytes.length,crc32(bytes)));
  return m;
}
function host(t, { sameBuild = false } = {}) {
  const base = path.resolve(process.env.LUKMODS_TEST_TEMP || os.tmpdir()); fs.mkdirSync(base,{recursive:true});
  const root = fs.mkdtempSync(path.join(base,'lukmods-hotfix-'));
  t.after(() => { assert(root.startsWith(base + path.sep)); fs.rmSync(root,{recursive:true,force:true}); });
  const gameDir = path.join(root,'game'), dataDir = path.join(root,'data');
  const oldBytes = Buffer.from('AAAABBBB'), wanted = Buffer.from('AAAACCCC');
  const old = catalog('1',2,oldBytes), current = catalog(sameBuild ? '1' : '2',3,wanted);
  const write = (file,data) => { fs.mkdirSync(path.dirname(file),{recursive:true}); fs.writeFileSync(file,data); };
  write(path.join(dataDir,'backups','old.bytes'),old.buf); write(path.join(dataDir,'backups','old.r'),oldBytes);
  const oldName = manifest.pack(old,0).name;
  const state = {files:{
    [path.join(files.resDir(gameDir),'default_package','ManifestFiles','old.bytes')]:{role:'manifest',backup:'backups/old.bytes',originalSha:files.sha256(old.buf)},
    [files.cachePath(gameDir,'default_package',oldName)]:{role:'camera',backup:'backups/old.r',originalSha:files.sha256(oldBytes)},
  }};
  const pack = manifest.pack(current,0), file = files.cachePath(gameDir,'default_package',pack.name);
  return {root,gameDir,dataDir,state,current,pack,file,wanted,write,recover:recovery.create({gameDir,dataDir,state,current})};
}

test('reassembles a shortened hotfix pack from original bundles and verified shifted new data', t => {
  const h = host(t), damaged = Buffer.from('XCCCC'); h.write(h.file,damaged);
  assert.equal(h.recover(h.pack),true); assert(fs.readFileSync(h.file).equals(h.wanted));
  const evidence = path.join(h.dataDir,'hotfix-recovery','1-to-2',h.pack.name+'-'+files.sha256(damaged)+'.r');
  assert(fs.readFileSync(evidence).equals(damaged));
  assert(fs.readFileSync(path.join(h.dataDir,'backups','old.r')).equals(Buffer.from('AAAABBBB')));
});

test('recovers a deleted hotfix pack using checksum-verified data in its partial download', t => {
  const h = host(t);
  h.write(path.join(files.resDir(h.gameDir),'default_package','TempFiles',h.pack.name+'.r.part'),h.wanted);
  assert.equal(h.recover(h.pack),true); assert(fs.readFileSync(h.file).equals(h.wanted));
});

test('incomplete or unknown data is left untouched rather than accepted as an original', t => {
  const h = host(t), damaged = Buffer.from('XCC'); h.write(h.file,damaged);
  assert.equal(h.recover(h.pack),false); assert(fs.readFileSync(h.file).equals(damaged));
  assert(!fs.existsSync(path.join(h.dataDir,'hotfix-recovery')));
});

test('a foreign change within the same game build is not overwritten', t => {
  const h = host(t,{sameBuild:true}), damaged = Buffer.from('XCCCC'); h.write(h.file,damaged);
  assert.equal(h.recover(h.pack),false); assert(fs.readFileSync(h.file).equals(damaged));
});

test('damaged original backups are rejected before any game file is changed', t => {
  const h = host(t), damaged = Buffer.from('XCCCC'); h.write(h.file,damaged);
  h.write(path.join(h.dataDir,'backups','old.r'),Buffer.from('BAD!'));
  assert.throws(() => h.recover(h.pack),/backup is damaged/); assert(fs.readFileSync(h.file).equals(damaged));
});
