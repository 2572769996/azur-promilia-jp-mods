'use strict';
// Downloading the mods' own files from its repository, with signature checks.
//
// release/manifest.json lists every published file with its SHA-256 and size. It is signed with
// the publisher's Ed25519 key (release/manifest.sig). Files are only written after their hash
// matches the signed manifest, so a changed or corrupted download is never used.
// `source` is either a URL (https://raw.githubusercontent.com/<user>/<repo>/<branch>) or, for
// development, a local folder holding a checkout of the repository.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const USER_AGENT = 'luk-mods';

/** SemVer precedence, including prereleases; hashes may differ within one release version. */
function compareVersions(a, b) {
  const parse = (v) => {
    const m = typeof v === 'string' && /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/.exec(v);
    if (!m) throw new Error(`Invalid release version: ${String(v)}.`);
    const pre = m[4] === undefined ? null : m[4].split('.');
    if (pre && pre.some((s) => /^0\d+$/.test(s))) throw new Error(`Invalid release version: ${v}.`);
    return { core: m.slice(1, 4).map(BigInt), pre };
  };
  const x = parse(a), y = parse(b);
  const cmp = (p, q) => p < q ? -1 : p > q ? 1 : 0;
  for (let i = 0; i < 3; i++) if (x.core[i] !== y.core[i]) return cmp(x.core[i], y.core[i]);
  if (!x.pre || !y.pre) return x.pre === y.pre ? 0 : x.pre ? -1 : 1;
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
    if (x.pre[i] === undefined || y.pre[i] === undefined) return x.pre[i] === undefined ? -1 : 1;
    const p = x.pre[i], q = y.pre[i];
    if (p === q) continue;
    const pn = /^\d+$/.test(p), qn = /^\d+$/.test(q);
    return pn && qn ? cmp(BigInt(p), BigInt(q)) : pn !== qn ? pn ? -1 : 1 : cmp(p, q);
  }
  return 0;
}

function olderReleaseMessage(installed, offered) {
  return compareVersions(offered, installed) < 0
    ? `Keeping installed v${installed}; the signed release v${offered} is older.`
    : null;
}

function isUrl(source) {
  return /^https?:\/\//i.test(source);
}

function sourceOf(config, settings = {}) {
  if (settings.source) return settings.source;
  if (process.env.LUKMODS_SOURCE) return process.env.LUKMODS_SOURCE;
  return `https://raw.githubusercontent.com/${config.repo}/${config.branch || 'main'}`;
}

function get(url, onProgress, redirects = 5) {
  const lib = url.startsWith('https:') ? require('https') : require('http');
  return new Promise((resolve, reject) => {
    const req = lib.get(url, { headers: { 'User-Agent': USER_AGENT, 'Cache-Control': 'no-cache' }, timeout: 30000 }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirects > 0) {
        res.resume();
        resolve(get(new URL(res.headers.location, url).toString(), onProgress, redirects - 1));
        return;
      }
      if (res.statusCode !== 200) {
        res.resume();
        reject(new Error(`Download failed (HTTP ${res.statusCode}): ${url}`));
        return;
      }
      const total = Number(res.headers['content-length']) || 0;
      const chunks = [];
      let got = 0;
      res.on('data', (c) => {
        chunks.push(c);
        got += c.length;
        if (onProgress) onProgress(got, total);
      });
      res.on('end', () => resolve(Buffer.concat(chunks)));
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error(`Download timed out: ${url}`)));
    req.on('error', reject);
  });
}

/** Bytes of a repository file. `bust` is added to the URL so a CDN never serves a stale copy. */
async function fetchFile(source, rel, { bust, onProgress } = {}) {
  if (!isUrl(source)) return fs.readFileSync(path.join(source, ...rel.split('/')));
  const url = `${source.replace(/\/+$/, '')}/${rel.split('/').map(encodeURIComponent).join('/')}${bust ? `?v=${bust}` : ''}`;
  return get(url, onProgress);
}

function publicKeyOf(config) {
  if (!config.publicKey || /PASTE|YOUR/i.test(config.publicKey)) throw new Error('This copy of the mod has no publisher key configured.');
  return crypto.createPublicKey({ key: Buffer.from(config.publicKey, 'base64'), format: 'der', type: 'spki' });
}

/** The signed release manifest, verified with `config.publicKey`. */
async function fetchManifest(source, config) {
  const bust = Date.now().toString(36);
  const [body, sig] = await Promise.all([
    fetchFile(source, 'release/manifest.json', { bust }),
    fetchFile(source, 'release/manifest.sig', { bust }),
  ]);
  const ok = crypto.verify(null, body, publicKeyOf(config), Buffer.from(sig.toString('utf8').trim(), 'base64'));
  if (!ok) throw new Error('The release manifest signature is not valid. Nothing was downloaded.');
  const manifest = JSON.parse(body.toString('utf8'));
  if (manifest.format !== 1 || !manifest.files) throw new Error('Unsupported release manifest.');
  return manifest;
}

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

function fileMatches(file, entry) {
  try {
    const st = fs.statSync(file);
    return st.size === entry.size && sha256(fs.readFileSync(file)) === entry.sha256;
  } catch {
    return false;
  }
}

/** Download `rel` to `dest` unless it already matches; returns true when it was downloaded. */
async function sync(source, manifest, rel, dest, onProgress) {
  const entry = manifest.files[rel];
  if (!entry) throw new Error(`${rel} is not part of this release.`);
  if (fileMatches(dest, entry)) return false;
  let data = await fetchFile(source, rel, { bust: entry.sha256.slice(0, 12), onProgress });
  if (sha256(data) !== entry.sha256) {
    // a CDN may still be serving the previous copy; try once more without the cache
    data = await fetchFile(source, rel, { bust: entry.sha256.slice(0, 12) + Date.now().toString(36), onProgress });
    if (sha256(data) !== entry.sha256) throw new Error(`${rel} does not match the signed release. Nothing was changed.`);
  }
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const tmp = `${dest}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, dest);
  return true;
}

module.exports = { USER_AGENT, compareVersions, olderReleaseMessage, isUrl, sourceOf, fetchFile, fetchManifest, sync, sha256, fileMatches };
