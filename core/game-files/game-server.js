'use strict';
// Original game files from the game's own download servers.
//
// Every pack the game downloads is served as <server>/<pack name>.r (the servers are listed in
// core\config.json, "gameServers"). A download is only used when its size and CRC-32 match the
// pack's entry in the game's manifest, so it is exactly the file the game itself would download.
//
// This is needed when a pack on disk is neither the original nor a file the mods built, e.g. after
// an in-game update patched a pack the mods had changed, or another tool changed it.
const fs = require('fs');
const path = require('path');
const files = require('./locate-game-files');

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)';

function servers() {
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'config.json'), 'utf8'));
    return (cfg.gameServers || []).filter((s) => /^https:\/\//i.test(s));
  } catch {
    return [];
  }
}

function get(url, redirects = 3) {
  return new Promise((resolve, reject) => {
    const req = require('https').get(url, { headers: { 'User-Agent': USER_AGENT }, timeout: 30000 }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirects > 0) {
        res.resume();
        resolve(get(new URL(res.headers.location, url).toString(), redirects - 1));
        return;
      }
      if (res.statusCode !== 200) {
        res.resume();
        reject(new Error(`HTTP ${res.statusCode}`));
        return;
      }
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve(Buffer.concat(chunks)));
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('timed out')));
    req.on('error', reject);
  });
}

/**
 * The original bytes of a pack target ({ name, size, crc, ... } from the manifest), or null when
 * no server has a copy that matches the manifest.
 */
async function downloadOriginal(target, log = () => {}) {
  const list = servers();
  if (!list.length || !target.name || !target.size) return null;
  log(`Downloading the original ${target.name}.r (${(target.size / 1e6).toFixed(1)} MB) from the game's server`);
  for (const server of list) {
    try {
      const buf = await get(`${server.replace(/\/+$/, '')}/${target.name}.r`);
      if (files.isOriginal(buf, target)) return buf;
      log(`  ${new URL(server).host}: the file does not match the game's manifest`);
    } catch (e) {
      log(`  ${new URL(server).host}: ${e.message}`);
    }
  }
  return null;
}

module.exports = { servers, downloadOriginal };
