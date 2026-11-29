'use strict';
// Merge bundle replacements without losing edits when two mods share a pack.
const manifest = require('../formats/yooasset-manifest');
const { crc32 } = require('../formats/crc32');

function replaceBundle(manifestTarget, outputs, target, rebuilt) {
  const packOutput = outputs.find(([t]) => t.file === target.file);
  const manifestOutput = outputs.find(([t]) => t.file === manifestTarget.file);
  if (!packOutput || !manifestOutput) throw new Error('Missing bundle output target.');
  const current = packOutput[1];
  let offset = target.slot.offset;
  let pack;
  const moved = rebuilt.length > target.slot.size;
  if (moved) {
    offset = current.length;
    pack = Buffer.concat([current, rebuilt]);
  } else {
    pack = Buffer.from(current);
    rebuilt.copy(pack, offset);
    pack.fill(0, offset + rebuilt.length, offset + target.slot.size);
  }
  const m = manifest.parse(manifestOutput[1]);
  const patchedManifest = manifest.withBundle(m, target.bundleId, { size: rebuilt.length, crc: crc32(rebuilt), offset }, pack.length, crc32(pack));
  packOutput[1] = pack;
  packOutput[3] = true;
  manifestOutput[1] = patchedManifest;
  manifestOutput[3] = true;
  return { moved };
}

module.exports = { replaceBundle };
