'use strict';
// Icons for the wiki, read from the installed game's own asset bundles (nothing is published):
// a UnityCN bundle holds a SerializedFile (v22, embedded type tree) with a Sprite and a Texture2D
// whose pixels are in the bundle's .resS stream. Formats decoded: DXT1 (10), DXT5 (12),
// RGBA32 (4), ARGB32 (5), RGB24 (3), BC7 (25) is not (returns null). Written as small PNGs.
// SerializedFile / type-tree layout: UnityPy (MIT), SerializedFile.py and TypeTreeNode.py.
const zlib = require('zlib');

// ---------------------------------------------------------------- SerializedFile (generic)

// Unity's shared type-tree strings this reader needs (offsets as in this game's Unity build).
const COMMON = { 49: 'Array', 161: 'float', 427: 'm_Name', 840: 'string', 894: 'TypelessData' };
const ALIGN = 0x4000;
const align4 = (n) => Math.ceil(n / 4) * 4;

/** Objects of a SerializedFile: [{ pathId, cls, at, size, root }] (root: its type tree). */
function objects(cab) {
  if (cab.readUInt32BE(8) !== 22 || cab[16] !== 0) throw new Error('Unsupported serialized file.');
  let p = 48;
  const i32 = () => {
    const v = cab.readInt32LE(p);
    p += 4;
    return v;
  };
  const dataAt = Number(cab.readBigUInt64BE(32));
  p = cab.indexOf(0, p) + 1 + 4;
  if (!cab[p++]) throw new Error('No type tree.');
  const types = [];
  for (let i = 0, n = i32(); i < n; i++) {
    const cls = i32();
    p += 3 + (cls === 114 ? 16 : 0) + 16;
    const nodes = i32();
    const strings = i32();
    const na = p;
    const sa = na + nodes * 32;
    const text = (r) => (r & 0x80000000 ? COMMON[r & 0x7fffffff] || `#${r & 0x7fffffff}` : cab.toString('utf8', sa + r, cab.indexOf(0, sa + r)));
    const roots = [];
    const stack = [];
    for (let j = 0; j < nodes; j++) {
      const a = na + j * 32;
      const level = cab[a + 2];
      const node = { type: text(cab.readUInt32LE(a + 4)), name: text(cab.readUInt32LE(a + 8)), size: cab.readInt32LE(a + 12), flags: cab.readUInt32LE(a + 20), children: [] };
      stack.length = level;
      if (level) stack[level - 1].children.push(node);
      else roots.push(node);
      stack.push(node);
    }
    p = sa + strings;
    const deps = i32();
    p += deps * 4;
    types.push({ cls, root: roots[0] });
  }
  const out = [];
  for (let i = 0, n = i32(); i < n; i++) {
    p = align4(p);
    const pathId = String(cab.readBigInt64LE(p));
    const off = Number(cab.readBigUInt64LE(p + 8));
    const size = cab.readUInt32LE(p + 16);
    const t = types[cab.readInt32LE(p + 20)];
    p += 24;
    out.push({ pathId, cls: t.cls, at: dataAt + off, size, root: t.root });
  }
  // script types, then the external files (PPtr m_FileID n -> externals[n - 1], "archive:/CAB-x/CAB-x")
  for (let i = 0, n = i32(); i < n; i++) {
    p += 4;
    p = align4(p) + 8;
  }
  out.externals = [];
  for (let i = 0, n = i32(); i < n; i++) {
    p = cab.indexOf(0, p) + 1 + 16 + 4;
    const end = cab.indexOf(0, p);
    out.externals.push(cab.toString('utf8', p, end));
    p = end + 1;
  }
  return out;
}

/** One object's fields as plain values (byte arrays as Buffers, 8-byte numbers as strings). */
function read(cab, obj) {
  let at = obj.at;
  const end = obj.at + obj.size;
  function val(node) {
    let v;
    if (at > end) throw new Error('Object read past its end.');
    if (node.children.length && node.children[0].type === 'Array') {
      const arr = node.children[0];
      const n = cab.readInt32LE(at);
      at += 4;
      const el = arr.children[1];
      if (el.size === 1 && !el.children.length) {
        v = cab.subarray(at, at + n);
        at += n;
      } else {
        v = [];
        for (let k = 0; k < n; k++) v.push(val(el));
      }
      if (arr.flags & ALIGN) at = align4(at);
    } else if (node.type === 'string') {
      const n = cab.readInt32LE(at);
      v = cab.toString('utf8', at + 4, at + 4 + n);
      at = align4(at + 4 + n);
    } else if (node.type === 'TypelessData') {
      const n = cab.readInt32LE(at);
      v = cab.subarray(at + 4, at + 4 + n);
      at += 4 + n;
    } else if (node.children.length) {
      v = {};
      for (const c of node.children) v[c.name] = val(c);
    } else {
      const s = node.size;
      v = node.type === 'float' ? cab.readFloatLE(at) : s === 1 ? cab[at] : s === 2 ? cab.readUInt16LE(at) : s === 4 ? cab.readInt32LE(at) : s === 8 ? String(cab.readBigInt64LE(at)) : null;
      at += Math.max(0, s);
    }
    if (node.flags & ALIGN) at = align4(at);
    return v;
  }
  return val(obj.root);
}

// ---------------------------------------------------------------- texture decoding

function rgb565(c) {
  return [((c >> 11) & 31) * 255 / 31, ((c >> 5) & 63) * 255 / 63, (c & 31) * 255 / 31];
}

/** DXT1 (8 bytes) or DXT5 (16 bytes) per 4x4 block -> RGBA (top row first, as Unity stores bottom-up). */
function decodeDXT(data, w, h, dxt5) {
  const out = Buffer.alloc(w * h * 4);
  const bw = Math.ceil(w / 4);
  const bh = Math.ceil(h / 4);
  const blockSize = dxt5 ? 16 : 8;
  for (let by = 0; by < bh; by++) {
    for (let bx = 0; bx < bw; bx++) {
      const b = (by * bw + bx) * blockSize;
      if (b + blockSize > data.length) continue;
      const alpha = new Array(16).fill(255);
      let c = b;
      if (dxt5) {
        const a0 = data[b];
        const a1 = data[b + 1];
        const pal = [a0, a1];
        if (a0 > a1) for (let k = 1; k < 7; k++) pal.push(((7 - k) * a0 + k * a1) / 7);
        else {
          for (let k = 1; k < 5; k++) pal.push(((5 - k) * a0 + k * a1) / 5);
          pal.push(0, 255);
        }
        // 16 x 3-bit indices in 48 bits (exact in a double)
        let bits = data.readUInt32LE(b + 2) + data.readUInt16LE(b + 6) * 4294967296;
        for (let k = 0; k < 16; k++) {
          alpha[k] = pal[bits % 8];
          bits = Math.floor(bits / 8);
        }
        c = b + 8;
      }
      const c0 = data.readUInt16LE(c);
      const c1 = data.readUInt16LE(c + 2);
      const p0 = rgb565(c0);
      const p1 = rgb565(c1);
      const cols = [p0, p1];
      if (dxt5 || c0 > c1) cols.push(p0.map((x, i) => (2 * x + p1[i]) / 3), p0.map((x, i) => (x + 2 * p1[i]) / 3));
      else cols.push(p0.map((x, i) => (x + p1[i]) / 2), [0, 0, 0]);
      const idx = data.readUInt32LE(c + 4);
      for (let k = 0; k < 16; k++) {
        const x = bx * 4 + (k & 3);
        const y = by * 4 + (k >> 2);
        if (x >= w || y >= h) continue;
        const ci = (idx >> (2 * k)) & 3;
        const o = ((h - 1 - y) * w + x) * 4; // flip: Unity's rows are bottom-up
        const col = cols[ci];
        out[o] = col[0];
        out[o + 1] = col[1];
        out[o + 2] = col[2];
        out[o + 3] = !dxt5 && c0 <= c1 && ci === 3 ? 0 : alpha[k];
      }
    }
  }
  return out;
}

function decodeRaw(data, w, h, format) {
  const out = Buffer.alloc(w * h * 4);
  const bpp = format === 3 ? 3 : 4;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * bpp;
      const o = ((h - 1 - y) * w + x) * 4;
      if (format === 5) (out[o] = data[i + 1]), (out[o + 1] = data[i + 2]), (out[o + 2] = data[i + 3]), (out[o + 3] = data[i]);
      else (out[o] = data[i]), (out[o + 1] = data[i + 1]), (out[o + 2] = data[i + 2]), (out[o + 3] = bpp === 4 ? data[i + 3] : 255);
    }
  }
  return out;
}

/** RGBA pixels of a Texture2D, or null for a format this does not decode. */
function decode(tex, pixels) {
  const { m_Width: w, m_Height: h, m_TextureFormat: f } = tex;
  if (f === 10) return decodeDXT(pixels, w, h, false);
  if (f === 12) return decodeDXT(pixels, w, h, true);
  if (f === 3 || f === 4 || f === 5) return decodeRaw(pixels, w, h, f);
  return null;
}

// ---------------------------------------------------------------- image helpers and PNG

/** Crop to rect (x, y from the top) and scale to fit `size` (box filter). */
function fit(rgba, w, h, rect, size) {
  const rx = Math.max(0, Math.floor(rect.x));
  const ry = Math.max(0, Math.floor(rect.y));
  const rw = Math.min(w - rx, Math.ceil(rect.width));
  const rh = Math.min(h - ry, Math.ceil(rect.height));
  const scale = Math.min(1, size / Math.max(rw, rh));
  const ow = Math.max(1, Math.round(rw * scale));
  const oh = Math.max(1, Math.round(rh * scale));
  const out = Buffer.alloc(ow * oh * 4);
  for (let y = 0; y < oh; y++) {
    for (let x = 0; x < ow; x++) {
      const x0 = rx + Math.floor(x / scale);
      const y0 = ry + Math.floor(y / scale);
      const x1 = Math.min(rx + rw, rx + Math.floor((x + 1) / scale));
      const y1 = Math.min(ry + rh, ry + Math.floor((y + 1) / scale));
      const sum = [0, 0, 0, 0];
      let n = 0;
      for (let yy = y0; yy < Math.max(y0 + 1, y1); yy++) {
        for (let xx = x0; xx < Math.max(x0 + 1, x1); xx++) {
          const i = (yy * w + xx) * 4;
          const a = rgba[i + 3];
          sum[0] += rgba[i] * a;
          sum[1] += rgba[i + 1] * a;
          sum[2] += rgba[i + 2] * a;
          sum[3] += a;
          n++;
        }
      }
      const o = (y * ow + x) * 4;
      if (sum[3]) for (let c = 0; c < 3; c++) out[o + c] = Math.round(sum[c] / sum[3]);
      out[o + 3] = Math.round(sum[3] / n);
    }
  }
  return { rgba: out, w: ow, h: oh };
}

const CRC = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return (buf) => {
    let c = -1;
    for (const b of buf) c = t[(c ^ b) & 255] ^ (c >>> 8);
    return (c ^ -1) >>> 0;
  };
})();

function png({ rgba, w, h }) {
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(CRC(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

/**
 * The PNG of a sprite bundle's image (fit into `size` px), or null.
 * nodes: [{ path, data }] of the bundle (the SerializedFile and its .resS).
 */
const SPRITE_ATLAS = 687078895;
const mainFile = (nodes) => nodes.find((n) => !/\.res[S]?$/i.test(n.path));
const str = (v) => (Buffer.isBuffer(v) ? v.toString('utf8') : String(v == null ? '' : v));

/** RGBA pixels of a Texture2D object of a bundle ({ rgba, w, h }), or null. */
function texturePixels(nodes, cab, texObj) {
  const tex = read(cab, texObj);
  let pixels = tex['image data'];
  if ((!pixels || !pixels.length) && tex.m_StreamData) {
    // m_StreamData is { offset, size, path } (read by position: "size" is a shared string not mapped above)
    const [offset, bytes, file] = Object.values(tex.m_StreamData);
    const res = nodes.find((n) => n.path === str(file).split('/').pop()) || nodes.find((n) => /\.resS$/i.test(n.path));
    if (!res || !Number(bytes)) return null;
    pixels = res.data.subarray(Number(offset), Number(offset) + Number(bytes));
  }
  const rgba = decode(tex, pixels);
  return rgba ? { rgba, w: tex.m_Width, h: tex.m_Height } : null;
}

/**
 * The PNG of a sprite (fit into `size` px), or null.
 *   nodes      [{ path, data }] of the sprite's bundle (its SerializedFile and .resS)
 *   name       the sprite's name, when the bundle holds several
 *   loadCab    (cab name) -> nodes of the bundle holding that SerializedFile, for sprites packed
 *              into a SpriteAtlas in another bundle; may return null
 */
function spritePng(nodes, size, name, loadCab) {
  const cab = mainFile(nodes);
  if (!cab) return null;
  const objs = objects(cab.data);
  const sprites = [];
  for (const o of objs.filter((x) => x.cls === 213)) {
    try {
      sprites.push(read(cab.data, o));
    } catch {}
  }
  const sprite = (name && sprites.find((s) => str(s.m_Name) === name)) || (sprites.length === 1 ? sprites[0] : null);
  if (name && sprites.length > 1 && !sprite) return null;
  const rd = sprite && sprite.m_RD;
  let image = null;
  let r = rd && rd.textureRect;

  // the texture is in this bundle
  const texId = rd && rd.texture && Number(rd.texture.m_FileID) === 0 && str(rd.texture.m_PathID);
  const texObj = (texId && texId !== '0' && objs.find((o) => o.cls === 28 && o.pathId === texId)) || (!sprite || !sprite.m_SpriteAtlas || str(sprite.m_SpriteAtlas.m_PathID) === '0' ? objs.find((o) => o.cls === 28) : null);
  if (texObj) image = texturePixels(nodes, cab.data, texObj);

  // packed into a SpriteAtlas (another bundle): its render data has the texture and the rect
  if (!image && sprite && sprite.m_SpriteAtlas && loadCab) {
    const ext = objs.externals[Number(sprite.m_SpriteAtlas.m_FileID) - 1];
    const atlasNodes = ext && loadCab(ext.split('/').pop());
    const atlasCab = atlasNodes && mainFile(atlasNodes);
    if (atlasCab) {
      const aObjs = objects(atlasCab.data);
      const atlasObj = aObjs.find((o) => o.cls === SPRITE_ATLAS && o.pathId === str(sprite.m_SpriteAtlas.m_PathID)) || aObjs.find((o) => o.cls === SPRITE_ATLAS);
      if (atlasObj) {
        const atlas = read(atlasCab.data, atlasObj);
        const key = JSON.stringify(Object.values(sprite.m_RenderDataKey || {}));
        const map = Object.values(atlas).find((v) => Array.isArray(v) && v.length && v[0] && typeof v[0] === 'object' && Object.keys(v[0]).length === 2 && !('m_FileID' in v[0]));
        const entry = (map || []).find((pair) => JSON.stringify(Object.values(Object.values(pair)[0])) === key);
        const data = entry && Object.values(entry)[1];
        if (data && data.texture) {
          const t = aObjs.find((o) => o.cls === 28 && o.pathId === str(data.texture.m_PathID));
          if (t) {
            image = texturePixels(atlasNodes, atlasCab.data, t);
            r = data.textureRect;
          }
        }
      }
    }
  }
  if (!image) return null;
  // the sprite's area of the texture (Unity's rect is from the bottom)
  let rect = { x: 0, y: 0, width: image.w, height: image.h };
  if (r && r.width > 0) rect = { x: r.x, y: image.h - r.y - r.height, width: r.width, height: r.height };
  return png(fit(image.rgba, image.w, image.h, rect, size));
}

/**
 * Write the icons the index uses into `outDir` (one PNG per game asset, kept between builds) and
 * point the index at them: every "ic" value (and a card's third value) anywhere in `index` is a
 * game asset path under Assets/Arts/ and becomes a file name ('' when there is none).
 *   core(rel)   requires a core module;  text(id) / count: the string pool
 */
function extract({ index, gameDir, outDir, text, count, core, log, size = 80 }) {
  const fs = require('fs');
  const path = require('path');
  const crypto = require('crypto');
  const manifest = core('formats/yooasset-manifest');
  const unitycn = core('formats/unitycn-bundle');
  const res = path.join(gameDir, 'AzurPromiliaJP_Data', '.res');
  const builtIn = path.join(gameDir, 'AzurPromiliaJP_Data', 'StreamingAssets', '.res');

  // every icon asked for, wherever it is in the index
  const wanted = new Set();
  const visit = (o, fn) => {
    if (Array.isArray(o)) o.forEach((v, k) => (typeof v === 'object' && v ? visit(v, fn) : null));
    else if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) (k === 'ic' && typeof v === 'string' ? fn(o, k) : typeof v === 'object' && v ? visit(v, fn) : null);
  };
  const cards = (fn) => {
    for (const e of index.entries || []) for (const x of e.x || []) for (const c of x.i || []) if (typeof c[2] === 'string') fn(c);
  };
  visit(index, (o, k) => o[k] && wanted.add(o[k]));
  cards((c) => c[2] && wanted.add(c[2]));

  const fileOf = (rel) => `${crypto.createHash('sha1').update(rel).digest('hex').slice(0, 16)}.png`;
  fs.mkdirSync(outDir, { recursive: true });
  const missing = [...wanted].filter((rel) => !fs.existsSync(path.join(outDir, fileOf(rel))));
  const done = new Map([...wanted].filter((rel) => !missing.includes(rel)).map((rel) => [rel, fileOf(rel)]));

  if (missing.length) {
    // asset path -> string ID; and every sprite atlas by its CAB name (CAB-<md5 of its bundle name>)
    // most UI art is under Assets/Arts/; some (the Kibo cards) under Assets/ResourcesAssets/
    const want = new Map(missing.flatMap((rel) => [[`Assets/Arts/${rel}`, rel], [`Assets/ResourcesAssets/${rel}`, rel]]));
    const ids = new Map();
    const atlasIds = new Map(); // string ID -> cab name
    for (let id = 1; id < count; id++) {
      const s = text(id);
      if (!s || s.length > 250 || !s.startsWith('Assets/')) continue;
      if (want.has(s)) ids.set(id, want.get(s));
      else if (s.endsWith('.spriteatlas')) {
        const bundleName = `d_${s.slice(0, -'.spriteatlas'.length).toLowerCase().split('/').join('_')}`;
        atlasIds.set(id, `cab-${crypto.createHash('md5').update(bundleName).digest('hex')}`);
      }
    }
    const m = manifest.load(res, 'default_package');
    const jobs = [];
    const atlasByCab = new Map();
    for (let i = 0; i < m.assets.count; i++) {
      const r = m.assets.offset + 24 * i;
      const sid = m.buf.readUInt32LE(r + 4);
      const rel = ids.get(sid);
      const cab = atlasIds.get(sid);
      if (rel) jobs.push({ rel, b: manifest.bundle(m, m.buf.readUInt32LE(r)) });
      if (cab) atlasByCab.set(cab, manifest.bundle(m, m.buf.readUInt32LE(r)));
    }
    const fds = new Map();
    const fileOfPack = (packIndex) => {
      if (fds.has(packIndex)) return fds.get(packIndex);
      const pack = manifest.pack(m, packIndex);
      const file = [path.join(res, 'default_package', 'BundleFiles', `${pack.name}.r`), path.join(builtIn, 'default_package', `${pack.name}.r`)].find((x) => fs.existsSync(x));
      const fd = file ? fs.openSync(file, 'r') : null;
      fds.set(packIndex, fd);
      return fd;
    };
    const loadBundle = (b) => {
      const fd = fileOfPack(b.pack);
      if (fd === null) return null;
      const buf = Buffer.alloc(b.size);
      fs.readSync(fd, buf, 0, b.size, b.offset);
      const bundle = unitycn.parse(buf);
      const payload = unitycn.payload(bundle, unitycn.makeCipher(bundle.cnBlob));
      return bundle.nodes.map((n) => ({ path: n.path, data: payload.subarray(n.offset, n.offset + n.size) }));
    };
    const atlasCache = new Map();
    const loadCab = (cab) => {
      const key = cab.toLowerCase();
      if (!atlasCache.has(key)) {
        const b = atlasByCab.get(key);
        let nodes = null;
        try {
          nodes = b ? loadBundle(b) : null;
        } catch {}
        atlasCache.set(key, nodes);
      }
      return atlasCache.get(key);
    };
    jobs.sort((a, b) => a.b.pack - b.b.pack || a.b.offset - b.b.offset);
    let made = 0;
    let failed = 0;
    try {
      for (const { rel, b } of jobs) {
        try {
          const nodes = loadBundle(b);
          // Kibo art (Appearances) is shown large; everything else is an icon
          const px = rel.startsWith('UI/Texture/PetBoxIcon/') ? 320 : size;
          const out = nodes && spritePng(nodes, px, path.basename(rel).replace(/[.][^.]+$/, ''), loadCab);
          if (!out) {
            failed++;
            continue;
          }
          fs.writeFileSync(path.join(outDir, fileOf(rel)), out);
          done.set(rel, fileOf(rel));
          made++;
        } catch {
          failed++;
        }
      }
    } finally {
      for (const fd of fds.values()) if (fd !== null) fs.closeSync(fd);
    }
    log(`Icons: ${made} made, ${done.size - made} kept, ${missing.length - made} unavailable (${failed} could not be read).`);
  }
  // shared objects are visited more than once: a value that is already a file name stays
  const isFile = (v) => /^[0-9a-f]{16}[.]png$/.test(v);
  visit(index, (o, k) => (o[k] = isFile(o[k]) ? o[k] : (o[k] && done.get(o[k])) || ''));
  cards((c) => (c[2] = isFile(c[2]) ? c[2] : (c[2] && done.get(c[2])) || ''));
}

module.exports = { objects, read, decode, png, spritePng, extract };
