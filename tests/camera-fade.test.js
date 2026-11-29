'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {cameraPrefab,manifestWithTwoBundles}=require('./fixtures');
const camera=require('../core/formats/camera-fade-config');
const noFade=require('../mods/no-fade/no-fade');
const manifest=require('../core/formats/yooasset-manifest');
const {replaceBundle}=require('../core/game-files/bundle-output');
const {crc32}=require('../core/formats/crc32');

test('finds the camera field through different metadata/string lengths and changes only that float',()=>{
  for(const name of ['a','a deliberately longer synthetic prefab name','']){
    const f=cameraPrefab({name});assert.equal(camera.read(f.data).startAngle,-38);
    const p=camera.write(f.data,-91);assert.equal(p.data.length,f.data.length);assert.equal(camera.read(p.data).startAngle,-91);
    assert(p.data.subarray(0,f.fieldAt).equals(f.data.subarray(0,f.fieldAt)));
    assert(p.data.subarray(f.fieldAt+4).equals(f.data.subarray(f.fieldAt+4)));
    assert(camera.write(p.data,-38).data.equals(f.data));
  }
});

test('fails closed for missing/ambiguous controllers, unsupported headers and malformed data',()=>{
  assert.throws(()=>camera.read(cameraPrefab({field:'renamed_start_angle'}).data),/Expected one/);
  assert.throws(()=>camera.read(cameraPrefab({count:2}).data),/found 2/);
  const bigEndian=cameraPrefab().data;bigEndian[16]=1;assert.throws(()=>camera.read(bigEndian),/Unsupported/);
  const truncated=cameraPrefab().data.subarray(0,120);assert.throws(()=>camera.read(truncated),/header|bounds/);
  assert.throws(()=>camera.write(cameraPrefab().data,NaN),/Invalid/);
});

test('no-fade is opt-in, contributes a build fingerprint and edits only the camera API',()=>{
  assert.equal(noFade.prepare({settings:{}}).fingerprint,null);assert.deepEqual(noFade.edits({settings:{enabled:false}}),{});
  assert(noFade.prepare({settings:{enabled:true}}).fingerprint);
  const edits=noFade.edits({settings:{enabled:true}});assert.deepEqual(Object.keys(edits),['camera-fade-config']);
  let value=-38;const stats=edits['camera-fade-config']({get startAngle(){return value;},setStartAngle(v){value=v;}});
  assert.equal(value,-91);assert.deepEqual(stats,{before:-38,startAngle:-91});
});

test('two bundle edits sharing one pack preserve both replacements and CRC/offset metadata',()=>{
  const pack=Buffer.from('AAAABBBB'),m=manifestWithTwoBundles();const mt={file:'manifest'};
  const outputs=[[{file:'pack'},pack,pack,false],[mt,m,m,false]];
  const a=Buffer.from('a new longer first bundle'),b=Buffer.from('B!');
  replaceBundle(mt,outputs,{file:'pack',bundleId:0,slot:{offset:0,size:4}},a);
  replaceBundle(mt,outputs,{file:'pack',bundleId:1,slot:{offset:4,size:4}},b);
  const built=outputs[0][1],parsed=manifest.parse(outputs[1][1]);
  for(const [id,bytes]of [[0,a],[1,b]]){
    const rec=manifest.bundle(parsed,id);assert(built.subarray(rec.offset,rec.offset+rec.size).equals(bytes));assert.equal(rec.crc,crc32(bytes));
  }
  assert.equal(manifest.pack(parsed,0).size,built.length);assert.equal(manifest.pack(parsed,0).crc,crc32(built));
  assert.equal(outputs.filter(([t])=>t.file==='pack').length,1);
});
