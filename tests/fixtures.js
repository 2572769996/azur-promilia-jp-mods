'use strict';
// Synthetic data only; no game assets or user files are included in the tests.
const align = (n, a = 4) => Math.ceil(n / a) * a;
const i32 = (v) => { const b = Buffer.alloc(4); b.writeInt32LE(v); return b; };
const string = (s) => { const raw = Buffer.from(s); const b = Buffer.alloc(align(4 + raw.length)); b.writeInt32LE(raw.length); raw.copy(b, 4); return b; };

function cameraPrefab({ angle = -38, name = 'synthetic camera', field = 'void_start_angle', count = 1 } = {}) {
  const node = (type, name, size, flags = 0, children = []) => ({ type, name, size, flags, children });
  const pointer = (name) => node('PPtr<Object>', name, 12, 0, [node('int','m_FileID',4),node('SInt64','m_PathID',8)]);
  const root = node('MonoBehaviour','Base',-1,0,[pointer('m_GameObject'),node('bool','m_Enabled',1,0x4000),pointer('m_Script'),node('string','m_Name',-1),node('bool','applyCollision',1,0x4000),node('float',field,4),node('float','void_max_angle',4),node('float','void_npc_distance',4),pointer('cameraOwner')]);
  const body = Buffer.concat([Buffer.alloc(12),Buffer.from([1,0,0,0]),Buffer.alloc(12),string(name),Buffer.from([1,0,0,0]),i32(0),i32(0),i32(0),Buffer.alloc(12)]);
  const fieldAt = 12+4+12+string(name).length+4;
  body.writeFloatLE(angle,fieldAt);body.writeFloatLE(-58,fieldAt+4);body.writeFloatLE(2,fieldAt+8);
  const nodes=[];const text=[];const offsets=new Map();let total=0;
  const ref=(s)=>{if(!offsets.has(s)){offsets.set(s,total);const b=Buffer.from(s+'\0');text.push(b);total+=b.length;}return offsets.get(s);};
  function flatten(n,level){const b=Buffer.alloc(32);b.writeUInt16LE(1);b[2]=level;b.writeUInt32LE(ref(n.type),4);b.writeUInt32LE(ref(n.name),8);b.writeInt32LE(n.size,12);b.writeInt32LE(nodes.length,16);b.writeUInt32LE(n.flags,20);nodes.push(b);for(const c of n.children)flatten(c,level+1);}
  flatten(root,0);
  const typeHead=Buffer.alloc(39);typeHead.writeInt32LE(114);typeHead.writeInt16LE(-1,5);
  const prefix=Buffer.concat([Buffer.from('0.0.0\0'),i32(19),Buffer.from([1]),i32(1),typeHead,i32(nodes.length),i32(total),...nodes,...text,i32(0),i32(count)]);
  const tableAt=align(48+prefix.length);const tablePad=tableAt-48-prefix.length;
  const table=Buffer.alloc(count*24);
  for(let j=0;j<count;j++){table.writeBigInt64LE(BigInt(j+1),j*24);table.writeBigUInt64LE(BigInt(j*align(body.length,8)),j*24+8);table.writeUInt32LE(body.length,j*24+16);}
  const meta=Buffer.concat([prefix,Buffer.alloc(tablePad),table,i32(0),i32(0),i32(0),Buffer.from([0])]);
  const dataAt=align(48+meta.length,16);const data=Buffer.alloc(count*align(body.length,8));for(let j=0;j<count;j++)body.copy(data,j*align(body.length,8));
  const header=Buffer.alloc(48);header.writeUInt32BE(22,8);header.writeUInt32BE(meta.length,20);header.writeBigUInt64BE(BigInt(dataAt+data.length),24);header.writeBigUInt64BE(BigInt(dataAt),32);
  return {data:Buffer.concat([header,meta,Buffer.alloc(dataAt-48-meta.length),data]),fieldAt:dataAt+fieldAt};
}

function manifestWithTwoBundles() {
  const text=(s)=>{const v=Buffer.from(s);const b=Buffer.alloc(2+v.length);b.writeUInt16LE(v.length);v.copy(b,2);return b;};
  const magic=Buffer.alloc(4);magic.writeUInt32LE(0x00594f4f);
  const bundles=Buffer.alloc(112);for(let i=0;i<2;i++){bundles.writeBigUInt64LE(4n,56*i);bundles.writeBigUInt64LE(BigInt(4*i),56*i+36);}
  const packs=Buffer.alloc(48);packs.writeBigUInt64LE(8n,32);
  return Buffer.concat([magic,text('2.3.1'),Buffer.alloc(11),text('fixture'),text('default_package'),text('1'),text(''),i32(0),i32(0),i32(2),bundles,i32(0),i32(0),i32(1),packs]);
}
module.exports={cameraPrefab,manifestWithTwoBundles};
