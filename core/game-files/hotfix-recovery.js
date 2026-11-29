'use strict';
// A game hotfix may repack bundles from a cache file our mods changed. Recreate
// an original pack only when every byte is covered by checksum-verified bundles.
const fs = require('fs');
const path = require('path');
const files = require('./locate-game-files');
const manifest = require('../formats/yooasset-manifest');
const { crc32 } = require('../formats/crc32');

function create({ gameDir, dataDir, state, current, log = () => {} }) {
  let originals;
  const saved = (rec) => {
    const file = path.resolve(dataDir, rec.backup), rel = path.relative(dataDir, file);
    if (rel.startsWith('..') || path.isAbsolute(rel)) throw new Error('Invalid hotfix backup path.');
    const data = fs.readFileSync(file);
    if (files.sha256(data) !== rec.originalSha) throw new Error('The original hotfix recovery backup is damaged.');
    return data;
  };
  function previous() {
    if (originals !== undefined) return originals;
    originals = null;
    const entries = Object.entries(state.files || {});
    const oldRecord = entries.find(([file, r]) => r.role === 'manifest' && file.includes('default_package'));
    if (!oldRecord) return null;
    const old = manifest.parse(saved(oldRecord[1]));
    if (old.build === current.build) return null;
    const known = new Map(), packs = manifest.packs(old);
    for (const [file, rec] of entries) {
      if (!['labels', 'camera'].includes(rec.role)) continue;
      const pack = packs.find((p) => p.name + '.r' === path.basename(file));
      if (!pack) continue;
      const data = saved(rec);
      if (data.length !== pack.size || crc32(data) !== pack.crc) throw new Error('The hotfix backup does not match its original manifest.');
      for (let i = 0; i < old.bundles.count; i++) {
        const b = manifest.bundle(old, i);
        if (b.pack !== pack.index) continue;
        const bytes = data.subarray(b.offset, b.offset + b.size);
        if (bytes.length !== b.size || crc32(bytes) !== b.crc) throw new Error('An original hotfix bundle is damaged.');
        known.set(b.size + ':' + b.crc, bytes);
      }
    }
    originals = { old, known };
    return originals;
  }
  return (pack) => {
    const file = files.cachePath(gameDir, 'default_package', pack.name);
    const raw = fs.existsSync(file) ? fs.readFileSync(file) : null;
    if (raw && raw.length === pack.size && crc32(raw) === pack.crc) return false;
    const before = previous();
    if (!before) return false;
    const partial = path.join(files.resDir(gameDir), 'default_package', 'TempFiles', pack.name + '.r.part');
    const fragments = [raw, fs.existsSync(partial) ? fs.readFileSync(partial) : null].filter(Boolean);
    const positions = fragments.map((data) => {
      const offsets = []; let at = -1;
      while ((at = data.indexOf('UnityFS\0', at + 1, 'ascii')) !== -1) offsets.push(at);
      return { data, offsets };
    });
    const spans = [];
    for (let i = 0; i < current.bundles.count; i++) {
      const b = manifest.bundle(current, i);
      if (b.pack !== pack.index) continue;
      let data = before.known.get(b.size + ':' + b.crc);
      if (!data) {
        for (const fragment of positions) {
          const offsets = new Set([b.offset, b.offset + fragment.data.length - pack.size, ...fragment.offsets]);
          for (const at of offsets) {
            if (at < 0 || at + b.size > fragment.data.length) continue;
            const bytes = fragment.data.subarray(at, at + b.size);
            if (crc32(bytes) === b.crc) { data = bytes; break; }
          }
          if (data) break;
        }
      }
      if (!data) return false;
      spans.push({ ...b, data });
    }
    spans.sort((a, b) => a.offset - b.offset);
    let end = 0;
    for (const span of spans) { if (span.offset !== end) return false; end += span.size; }
    if (end !== pack.size) return false;
    const rebuilt = Buffer.concat(spans.map((b) => b.data));
    if (rebuilt.length !== pack.size || crc32(rebuilt) !== pack.crc) return false;
    // Preserve the failed hotfix file separately from the original-file backups.
    const evidence = path.join(dataDir, 'hotfix-recovery', `${before.old.build}-to-${current.build}`);
    if (raw) {
      const backup = path.join(evidence, pack.name + '-' + files.sha256(raw) + '.r');
      fs.mkdirSync(evidence, { recursive: true });
      if (!fs.existsSync(backup)) files.writeAtomic(backup, raw);
    }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    files.writeAtomic(file, rebuilt);
    log(`Recovered original ${pack.name}.r after game hotfix ${before.old.build} -> ${current.build}; all bundle and pack checksums verified.`);
    return true;
  };
}

module.exports = { create };
