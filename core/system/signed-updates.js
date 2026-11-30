'use strict';
// Downloading the mods' own files from its repository, with signature checks.
//
// A release lists every published file with its SHA-256 and size, in two signed parts:
//   release/code.json          everything except the translations; signed with the publisher's
//                              Ed25519 key (config.publicKey) only
//   release/translations.json  mods/localization/translations/** only; signed with the publisher's
//                              key or a translator's key (translationKeys in the release's own
//                              core/config.json, so the publisher adds and revokes them)
// Each has a .sig next to it. release/manifest.json (everything, publisher only) is the older
// single-part form, still read when a source has no code.json. Files are only written after their
// hash matches a signed list, so a changed or corrupted download is never used.
// `source` is either a URL (https://raw.githubusercontent.com/<user>/<repo>/<branch>) or, for
// development, a local folder holding a checkout of the repository.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const USER_AGENT = 'luk-mods';

/**
 * A message when the signed release is older than the installed core (its version x.y.z in
 * core\config.json), so an update never downgrades the code; null otherwise, and also when either
 * version cannot be read (then updates work as before).
 */
function olderReleaseMessage(installed, offered) {
  const parse = (v) => (/^(\d+)\.(\d+)\.(\d+)/.exec(String(v || '')) || []).slice(1).map(Number);
  const a = parse(installed);
  const b = parse(offered);
  if (a.length !== 3 || b.length !== 3) return null;
  for (let i = 0; i < 3; i++) {
    if (b[i] !== a[i]) return b[i] < a[i] ? `Keeping installed v${installed}; the signed release v${offered} is older.` : null;
  }
  return null;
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

/** Files a translator's key may sign. Everything else needs the publisher's key. */
const TRANSLATIONS = 'mods/localization/translations/';
const isTranslation = (rel) => rel.startsWith(TRANSLATIONS);

const keyOf = (base64) => crypto.createPublicKey({ key: Buffer.from(base64, 'base64'), format: 'der', type: 'spki' });
const signedBy = (body, sig, key) => crypto.verify(null, body, key, Buffer.from(sig.toString('utf8').trim(), 'base64'));

/**
 * The signed release: { format, name, version, created, serial, files, signers }. `read(rel)`
 * returns a repository file's bytes (and rejects when it is missing). Both parts are checked:
 * code with the publisher's key; translations with the publisher's key or a translator key listed
 * in the release's verified core/config.json. Same rules as core/install/initialize.js.
 */
async function verifyRelease(read, ownerKey) {
  const [codeBody, codeSig] = await Promise.all([read('release/code.json').catch(() => null), read('release/code.sig').catch(() => null)]);
  if (!codeBody || !codeSig) {
    // an older source: one manifest for everything, publisher only
    const [body, sig] = await Promise.all([read('release/manifest.json'), read('release/manifest.sig')]);
    if (!signedBy(body, sig, ownerKey)) throw new Error('The release manifest signature is not valid. Nothing was downloaded.');
    const m = JSON.parse(body.toString('utf8'));
    if (m.format !== 1 || !m.files) throw new Error('Unsupported release manifest.');
    return { ...m, signers: { code: 'publisher', translations: 'publisher' } };
  }
  if (!signedBy(codeBody, codeSig, ownerKey)) throw new Error('The release signature (code) is not valid. Nothing was downloaded.');
  const code = JSON.parse(codeBody.toString('utf8'));
  if (code.format !== 2 || code.part !== 'code' || !code.files) throw new Error('Unsupported release manifest.');
  if (Object.keys(code.files).some(isTranslation)) throw new Error('The release code list includes translation files.');

  // translator keys come from the config.json this release ships, checked against the code list
  const cfgEntry = code.files['core/config.json'];
  const cfgBody = cfgEntry && (await read('core/config.json'));
  if (!cfgBody || sha256(cfgBody) !== cfgEntry.sha256) throw new Error('core/config.json does not match the signed release. Nothing was downloaded.');
  const translators = (JSON.parse(cfgBody.toString('utf8')).translationKeys || []).filter((k) => k && k.key);

  const [trBody, trSig] = await Promise.all([read('release/translations.json'), read('release/translations.sig')]);
  let translationsBy = signedBy(trBody, trSig, ownerKey) ? 'publisher' : null;
  for (const k of translators) {
    if (translationsBy) break;
    try {
      if (signedBy(trBody, trSig, keyOf(k.key))) translationsBy = k.name || 'translator';
    } catch {}
  }
  if (!translationsBy) throw new Error('The release signature (translations) is not valid. Nothing was downloaded.');
  const tr = JSON.parse(trBody.toString('utf8'));
  if (tr.format !== 2 || tr.part !== 'translations' || !tr.files) throw new Error('Unsupported release manifest.');
  if (!Object.keys(tr.files).every(isTranslation)) throw new Error('The release translation list includes files outside the translations.');

  return {
    format: 2,
    name: code.name,
    version: code.version,
    created: code.created > tr.created ? code.created : tr.created,
    serial: Math.max(code.serial || 0, tr.serial || 0),
    files: { ...code.files, ...tr.files },
    signers: { code: 'publisher', translations: translationsBy },
  };
}

/** The signed release from `source`, checked with `config.publicKey`. */
async function fetchManifest(source, config) {
  const bust = Date.now().toString(36);
  return verifyRelease((rel) => fetchFile(source, rel, { bust }), publicKeyOf(config));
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

module.exports = { USER_AGENT, TRANSLATIONS, isTranslation, olderReleaseMessage, isUrl, sourceOf, fetchFile, verifyRelease, fetchManifest, sync, sha256, fileMatches };
