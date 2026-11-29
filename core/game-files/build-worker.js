'use strict';
// Runs a build (or Remove all mods) off the launcher's main thread so its window stays responsive.
// workerData: { op: 'build' | 'restore', gameDir, dataDir, fingerprint, mods: [{ id, version, settings, inputs, entry }] }
const path = require('path');
const { parentPort, workerData } = require('worker_threads');
const builder = require('./build-game-files');

(async () => {
  const log = (m) => parentPort.postMessage({ log: m });
  const progress = (frac, text) => parentPort.postMessage({ progress: { frac, text } });
  const { op, gameDir, dataDir } = workerData;
  let result;
  if (op === 'build') {
    const mods = workerData.mods.map((m) => ({ ...m, module: require(path.resolve(m.entry)) }));
    result = await builder.build({ gameDir, dataDir, fingerprint: workerData.fingerprint, mods, log, progress });
  } else if (op === 'restore') {
    result = { restored: builder.restoreAll({ dataDir, log }) };
  } else {
    throw new Error(`Unknown operation ${op}`);
  }
  parentPort.postMessage({ done: result });
})().catch((e) => {
  parentPort.postMessage({ error: e && e.message ? e.message : String(e), foreign: e instanceof builder.ForeignFileError });
});
