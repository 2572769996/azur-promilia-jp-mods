'use strict';
// The world camera prefab contains the camera fade controller. Read its embedded
// Unity type tree to locate void_start_angle; never patch an archive byte offset.
// SerializedFile v22 / blob type-tree layout: UnityPy (MIT), SerializedFile.py
// and TypeTreeNode.py. Only the supported little-endian, embedded-tree layout is
// accepted. Unknown objects and every byte outside the float remain unchanged.
const ALIGN = 0x4000;
const COMMON = { 49: 'Array', 161: 'float', 263: 'MonoBehaviour', 374: 'm_GameObject', 427: 'm_Name', 490: 'm_Script', 840: 'string', 894: 'TypelessData' };
const align4 = (n) => Math.ceil(n / 4) * 4;

function controller(cab) {
  let p = 48;
  const need = (at, n, end = cab.length) => {
    if (!Number.isSafeInteger(at) || n < 0 || at < 0 || at + n > end) throw new Error('Invalid camera prefab bounds.');
  };
  const i32 = () => { need(p, 4); const n = cab.readInt32LE(p); p += 4; return n; };
  const count = (max) => { const n = i32(); if (n < 0 || n > max) throw new Error('Invalid camera prefab count.'); return n; };
  const cstring = () => { const end = cab.indexOf(0, p); if (end < p) throw new Error('Unterminated camera prefab string.'); p = end + 1; };
  need(0, 48);
  if (cab.readUInt32BE(8) !== 22 || cab[16] !== 0) throw new Error('Unsupported camera prefab serialization (expected little-endian v22).');
  const dataAt = Number(cab.readBigUInt64BE(32));
  if (Number(cab.readBigUInt64BE(24)) !== cab.length || dataAt < 48 || dataAt > cab.length) throw new Error('Invalid camera prefab header.');
  cstring(); // Unity version; the JP client can store 0.0.0 here.
  i32(); // target platform
  need(p, 1);
  if (!cab[p++]) throw new Error('The camera prefab has no embedded type tree.');
  const types = [];
  for (let i = 0, n = count(10000); i < n; i++) {
    const classId = i32();
    need(p, 3 + (classId === 114 ? 16 : 0) + 16);
    p += 3 + (classId === 114 ? 16 : 0) + 16; // stripped, script index, script GUID, type hash
    const nodes = count(100000);
    const strings = count(16 * 1024 * 1024);
    const nodeAt = p;
    need(nodeAt, nodes * 32 + strings);
    const stringsAt = nodeAt + nodes * 32;
    const text = (ref) => {
      if (ref & 0x80000000) return COMMON[ref & 0x7fffffff] || `#${ref & 0x7fffffff}`;
      const at = stringsAt + ref;
      const end = cab.indexOf(0, at);
      if (ref >= strings || end < at || end >= stringsAt + strings) throw new Error('Invalid camera type-tree string.');
      return cab.toString('utf8', at, end);
    };
    const roots = [];
    const stack = [];
    for (let j = 0; j < nodes; j++) {
      const at = nodeAt + j * 32;
      const level = cab[at + 2];
      const node = { type: text(cab.readUInt32LE(at + 4)), name: text(cab.readUInt32LE(at + 8)), size: cab.readInt32LE(at + 12), flags: cab.readUInt32LE(at + 20), children: [] };
      if (level > stack.length) throw new Error('Invalid camera type-tree nesting.');
      stack.length = level;
      if (level) stack[level - 1].children.push(node); else roots.push(node);
      stack.push(node);
    }
    p = stringsAt + strings;
    const dependencies = count(100000);
    need(p, dependencies * 4);
    p += dependencies * 4;
    types.push({ classId, roots });
  }
  const matches = [];
  for (let i = 0, n = count(1000000); i < n; i++) {
    p = align4(p);
    need(p, 24, dataAt);
    const relative = Number(cab.readBigUInt64LE(p + 8));
    const bytes = cab.readUInt32LE(p + 16);
    const type = types[cab.readInt32LE(p + 20)];
    p += 24;
    need(dataAt + relative, bytes);
    if (!type) throw new Error('Invalid camera prefab type index.');
    if (type.classId !== 114 || type.roots.length !== 1) continue;
    const root = type.roots[0];
    const names = new Set(root.children.map((c) => c.name));
    if (!['void_start_angle', 'void_max_angle', 'void_npc_distance', 'applyCollision', 'cameraOwner'].every((name) => names.has(name))) continue;
    const base = dataAt + relative;
    const limit = base + bytes;
    const spans = new Map();
    function walk(node, at, top = false) {
      const begin = at;
      if (node.type === 'string') {
        need(at, 4, limit);
        const len = cab.readInt32LE(at);
        need(at + 4, len, limit);
        at = align4(at + 4 + len);
      } else if (node.children.length && node.children[0].type === 'Array') {
        const array = node.children[0];
        if (array.children.length !== 2) throw new Error('Unsupported camera array.');
        need(at, 4, limit);
        const len = cab.readInt32LE(at);
        if (len < 0 || len > 1000000) throw new Error('Invalid camera array count.');
        at += 4;
        for (let k = 0; k < len; k++) at = walk(array.children[1], at);
        if (array.flags & ALIGN) at = align4(at);
      } else if (node.children.length) {
        for (const child of node.children) {
          const first = at;
          at = walk(child, at);
          if (top) spans.set(child.name, { at: first, end: at, type: child.type });
        }
      } else {
        if (node.size < 0) throw new Error('Unsupported variable camera field.');
        at += node.size;
      }
      if (node.flags & ALIGN) at = align4(at);
      need(begin, at - begin, limit);
      return at;
    }
    if (walk(root, base, true) !== limit) throw new Error('The camera controller has an unexpected serialized size.');
    const angle = spans.get('void_start_angle');
    if (!angle || angle.type !== 'float' || angle.end - angle.at !== 4) throw new Error('The camera fade angle is not a float.');
    const value = cab.readFloatLE(angle.at);
    if (!Number.isFinite(value) || value < -180 || value > 180) throw new Error('The camera fade angle is outside the supported range.');
    matches.push({ at: angle.at, startAngle: value });
  }
  if (matches.length !== 1) throw new Error(`Expected one world-camera fade controller, found ${matches.length}.`);
  return matches[0];
}

function read(cab) { return { startAngle: controller(cab).startAngle }; }

function write(cab, angle) {
  if (!Number.isFinite(angle) || angle < -180 || angle > 180) throw new Error('Invalid camera fade angle.');
  const field = controller(cab);
  const data = Buffer.from(cab);
  data.writeFloatLE(angle, field.at);
  return { data, changed: field.startAngle !== angle, before: field.startAngle, startAngle: angle };
}

module.exports = { read, write };
