'use strict';
// The global string pool ("VString", Assets/ResourcesAssets/Config/VString/vstring.bytes).
//
// Decrypted layout (all positions absolute):
//   0x1018  hash section: u32 total, u32 start (=0x1018), u32 bucket offsets, u32 bucket data,
//           u32 bucket count, u32 entry count
//   start + total  string section: u32 total, u32 start, u32 offsets table, u32 strings, u32 count
//           u32[count] absolute position of each string; string = i32 length (-1 = null) + UTF-8
// The string section ends at end of file. Strings are deduplicated, so one ID can be used by
// many table rows.
//
// Patching repoints an ID's offset entry at new UTF-8 appended to the end of the file and
// grows the section's total. IDs, hashes and the tables that reference them stay as they are.
const { BODY_START } = require('./mmap-cipher');

const SELF_PATH = 'Assets/ResourcesAssets/Config/VString/vstring.bytes';

function parse(buf) {
  const hTotal = buf.readUInt32LE(BODY_START);
  const hStart = buf.readUInt32LE(BODY_START + 4);
  const hIndex = buf.readUInt32LE(BODY_START + 8);
  const nBuckets = buf.readUInt32LE(BODY_START + 16);
  const hBody = buf.readUInt32LE(BODY_START + 12);
  if (hStart !== BODY_START || hIndex !== hStart + 24 || hBody !== hIndex + 4 * nBuckets) {
    throw new Error('Unexpected string pool layout (hash section).');
  }
  const s = BODY_START + hTotal;
  if (s + 20 > buf.length) throw new Error('Unexpected string pool layout (string header).');
  const total = buf.readUInt32LE(s);
  const start = buf.readUInt32LE(s + 4);
  const offsets = buf.readUInt32LE(s + 8);
  const strings = buf.readUInt32LE(s + 12);
  const count = buf.readUInt32LE(s + 16);
  if (start !== s || offsets !== s + 20 || strings !== offsets + 4 * count || s + total !== buf.length) {
    throw new Error('Unexpected string pool layout (string section).');
  }
  return { header: s, total, offsets, strings, count };
}

function offsetOf(buf, info, id) {
  return buf.readUInt32LE(info.offsets + 4 * id);
}

function get(buf, info, id) {
  const o = offsetOf(buf, info, id);
  const n = buf.readInt32LE(o);
  return n < 0 ? null : buf.toString('utf8', o + 4, o + 4 + n);
}

/** Raw bytes of a string (no decoding), or null. */
function bytes(buf, info, id) {
  const o = offsetOf(buf, info, id);
  const n = buf.readInt32LE(o);
  return n < 0 ? null : buf.subarray(o + 4, o + 4 + n);
}

/** The ID of an exact string, by linear scan (fast enough for a handful of lookups). */
function find(buf, info, text) {
  const want = Buffer.from(text, 'utf8');
  for (let id = 1; id < info.count; id++) {
    const o = offsetOf(buf, info, id);
    if (buf.readInt32LE(o) === want.length && buf.compare(want, 0, want.length, o + 4, o + 4 + want.length) === 0) {
      return id;
    }
  }
  return -1;
}

/**
 * A new decrypted pool with `replacements` (Map id -> string) applied.
 * Identical replacement strings are stored once.
 */
function patch(buf, info, replacements) {
  const unique = new Map();
  let extra = 0;
  for (const text of replacements.values()) {
    if (!unique.has(text)) {
      const b = Buffer.from(text, 'utf8');
      unique.set(text, { b, at: 0 });
      extra += 4 + b.length;
    }
  }
  const out = Buffer.alloc(buf.length + extra);
  buf.copy(out, 0);
  let at = buf.length;
  for (const entry of unique.values()) {
    entry.at = at;
    out.writeInt32LE(entry.b.length, at);
    entry.b.copy(out, at + 4);
    at += 4 + entry.b.length;
  }
  for (const [id, text] of replacements) {
    if (id <= 0 || id >= info.count) throw new Error(`String ID ${id} is out of range.`);
    out.writeUInt32LE(unique.get(text).at, info.offsets + 4 * id);
  }
  out.writeUInt32LE(info.total + extra, info.header);
  return out;
}

module.exports = { SELF_PATH, parse, get, bytes, find, patch };
