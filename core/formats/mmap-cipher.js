'use strict';
// The game's "MMap" container, used by the string pool and the text tables.
//
// Layout: u32 version (1), u32 key length (4112), an AES-256-CBC encrypted key block that
// decrypts to a 4096-byte seed, then the body. Every body byte at absolute file position p is
// XORed with seed[((p & 0xFFF) + seed[(p >> 12) & 0xFF]) & 0xFFF]. XOR is its own inverse, so
// the same function encrypts and decrypts, and bytes appended later are encrypted by position.
const crypto = require('crypto');

const AES_KEY = Buffer.from('c622794f63860f3c6e18132e2f08892aff235ae89110595c1f1e3092c81cf297', 'hex');
const AES_IV = Buffer.from('9774562a1898c9f71b4a3a0af29edfeb', 'hex');
const HEADER = Buffer.from('0100000010100000', 'hex'); // version 1, key block 4112 bytes
const BODY_START = 8 + 4112; // 0x1018

function isMMap(buf) {
  return buf.length > BODY_START && buf.subarray(0, 8).equals(HEADER);
}

function seedOf(buf) {
  if (!isMMap(buf)) throw new Error('Not an MMap container.');
  const decipher = crypto.createDecipheriv('aes-256-cbc', AES_KEY, AES_IV);
  const seed = Buffer.concat([decipher.update(buf.subarray(8, BODY_START)), decipher.final()]);
  if (seed.length !== 4096) throw new Error('Unexpected MMap key length.');
  return seed;
}

/** XOR `buf[from, to)` in place (absolute file positions). */
function crypt(buf, seed, from = BODY_START, to = buf.length) {
  let p = from;
  while (p < to) {
    const page = p >>> 12;
    const end = Math.min(to, (page + 1) << 12);
    const rot = seed[page & 0xff];
    for (; p < end; p++) buf[p] ^= seed[(p + rot) & 0xfff];
  }
  return buf;
}

/** A decrypted copy of the whole file. */
function decode(raw) {
  const seed = seedOf(raw);
  return { seed, data: crypt(Buffer.from(raw), seed) };
}

/** Re-encrypt a decrypted buffer (in place) with its original seed; the header is untouched. */
function encode(plain, seed) {
  return crypt(plain, seed);
}

/** Decrypt only `len` bytes at absolute position `pos` (for cheap identification). */
function peek(raw, seed, pos, len) {
  const out = Buffer.from(raw.subarray(pos, pos + len));
  for (let i = 0; i < out.length; i++) {
    const p = pos + i;
    out[i] ^= seed[(p + seed[(p >>> 12) & 0xff]) & 0xfff];
  }
  return out;
}

module.exports = { BODY_START, isMMap, seedOf, crypt, decode, encode, peek };
