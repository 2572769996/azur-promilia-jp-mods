'use strict';
// The fixed interface labels (Assets/ResourcesLang/jp/UI/StaticText/ast_staticTextKeyConfig.asset):
// buttons, toggles and headings the game reads from a MonoBehaviour instead of the string pool.
//
// Approach from torikushiii/AzurPromiliaEnglish (patcher/bundles.py, MIT licence): the object is
// the first in its serialized file. After its name come a language string and a list of
// (key, value) string pairs, each string an i32 length + UTF-8 padded to 4 bytes. New values are
// written in place and the object shrinks; zeros fill the rest of its old space so nothing
// after it moves, and its size in the object table is updated.
const NAME = 'ast_staticTextKeyConfig';

const align4 = (n) => (n + 3) & ~3;

function readString(buf, pos) {
  const n = buf.readInt32LE(pos);
  if (n < 0 || n > buf.length - pos - 4) throw new Error('The interface label table has an unexpected format.');
  return [buf.toString('utf8', pos + 4, pos + 4 + n), align4(pos + 4 + n)];
}

function locate(cab) {
  const version = cab.readUInt32BE(8);
  if (version < 22) throw new Error('The interface label file uses an unsupported format.');
  const dataAt = Number(cab.readBigUInt64BE(32));
  const name = Buffer.from(NAME, 'latin1');
  const hits = [];
  for (let at = cab.indexOf(name); at >= 0; at = cab.indexOf(name, at + 1)) {
    if (at >= 4 && at % 4 === 0 && cab.readInt32LE(at - 4) === name.length) hits.push(at);
  }
  if (hits.length !== 1) throw new Error('The interface label table was not found.');
  let [, pos] = readString(cab, hits[0] - 4);
  const langAt = pos;
  let lang;
  [lang, pos] = readString(cab, pos);
  const count = cab.readInt32LE(pos);
  pos += 4;
  const pairs = [];
  for (let i = 0; i < count; i++) {
    let key;
    let value;
    [key, pos] = readString(cab, pos);
    const valueAt = pos;
    [value, pos] = readString(cab, pos);
    pairs.push({ key, value, valueAt, valueEnd: pos });
  }
  // The object table entry for this object: byteStart 0 (i64) followed by its byte size (u32).
  const entry = Buffer.alloc(12);
  entry.writeBigInt64LE(0n, 0);
  entry.writeUInt32LE(pos - dataAt, 8);
  const sizeAt = cab.indexOf(entry);
  const again = sizeAt >= 0 ? cab.indexOf(entry, sizeAt + 1) : -1;
  if (!(dataAt < hits[0] && hits[0] < pos) || sizeAt < 0 || sizeAt >= dataAt || (again >= 0 && again < dataAt)) {
    throw new Error('The interface label table has an unexpected format.');
  }
  return { dataAt, langAt, lang, pairs, end: pos, sizeAt: sizeAt + 8 };
}

function read(cab) {
  return locate(cab).pairs.map(({ key, value }) => ({ key, value }));
}

/** A same-length copy of `cab` with values replaced (Map key -> text). */
function write(cab, values) {
  const t = locate(cab);
  const parts = [cab.subarray(0, t.pairs.length ? t.pairs[0].valueAt : t.end)];
  let changed = 0;
  for (let i = 0; i < t.pairs.length; i++) {
    const p = t.pairs[i];
    const next = i + 1 < t.pairs.length ? t.pairs[i + 1].valueAt : t.end;
    const text = values.get(p.key);
    if (text !== undefined && text !== p.value) {
      const b = Buffer.from(text, 'utf8');
      const s = Buffer.alloc(align4(4 + b.length));
      s.writeInt32LE(b.length, 0);
      b.copy(s, 4);
      parts.push(s, cab.subarray(p.valueEnd, next));
      changed++;
    } else {
      parts.push(cab.subarray(p.valueAt, next));
    }
  }
  const body = Buffer.concat(parts);
  const oldSize = t.end - t.dataAt;
  const newSize = body.length - t.dataAt;
  if (newSize > oldSize) {
    throw new Error(`The translated interface labels need ${newSize - oldSize} more bytes than the Japanese ones.`);
  }
  const out = Buffer.concat([body, Buffer.alloc(t.end - body.length), cab.subarray(t.end)]);
  out.writeUInt32LE(newSize, t.sizeAt);
  return { data: out, changed, spare: oldSize - newSize };
}

module.exports = { NAME, read, write };
