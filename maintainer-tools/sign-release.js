#!/usr/bin/env node
'use strict';
// Sign the release: every file players can download, with its SHA-256 and size.
//   node maintainer-tools/sign-release.js
// Run it after changing anything under core/ or mods/, then commit release/ with those changes.
// Published: core/**, mods/** (except master.csv and todo/ folders), the top-level .bat/.sh scripts.
//
// A release has two signed parts (see core/system/signed-updates.js):
//   release/code.json + .sig          everything except the translations    publisher's key only
//   release/translations.json + .sig  mods/localization/translations/**    publisher or translator
// With the publisher's key both parts are signed, plus release/manifest.json + .sig (everything in
// one list) for installs from before the two-part release. With a translator's key (listed in
// core/config.json translationKeys) only the translations part is signed; code changes then wait
// for the publisher.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { keyFile } = require('./signing-key-path');

const ROOT = path.join(__dirname, '..');
const RELEASE = path.join(ROOT, 'release');
const isTranslation = (rel) => rel.startsWith('mods/localization/translations/');

function walk(rel) {
  const out = [];
  for (const e of fs.readdirSync(path.join(ROOT, ...rel.split('/')), { withFileTypes: true })) {
    const r = `${rel}/${e.name}`;
    if (e.isDirectory()) {
      if (e.name !== 'todo') out.push(...walk(r));
    } else if (e.name !== 'master.csv' && !e.name.endsWith('.tmp')) {
      out.push(r);
    }
  }
  return out;
}

const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'core', 'config.json'), 'utf8'));
if (!cfg.publicKey || /PASTE/.test(cfg.publicKey)) throw new Error('Run maintainer-tools/create-signing-key.js first.');
if (!fs.existsSync(keyFile)) throw new Error(`No signing key at ${keyFile}. See "For maintainers" in CONTRIBUTING.md.`);
const key = crypto.createPrivateKey(fs.readFileSync(keyFile));
const pub = crypto.createPublicKey(key).export({ format: 'der', type: 'spki' }).toString('base64');
const translator = (cfg.translationKeys || []).find((k) => k.key === pub);
const publisher = pub === cfg.publicKey;
if (!publisher && !translator) {
  throw new Error(`The signing key at ${keyFile} is neither the publisher's key nor a translator key in core/config.json.`);
}

for (const id of fs.readdirSync(path.join(ROOT, 'mods'))) {
  const meta = JSON.parse(fs.readFileSync(path.join(ROOT, 'mods', id, 'mod.json'), 'utf8'));
  if (meta.id !== id) throw new Error(`mods/${id}/mod.json has id "${meta.id}"; it must match its folder name.`);
  if (!fs.existsSync(path.join(ROOT, 'mods', id, meta.entry))) throw new Error(`mods/${id}: its entry ${meta.entry} is missing.`);
}

const scripts = fs.readdirSync(ROOT).filter((n) => /\.(bat|sh)$/i.test(n));
const rels = [...walk('core'), ...walk('mods'), ...scripts].sort();
const files = {};
for (const rel of rels) {
  const data = fs.readFileSync(path.join(ROOT, ...rel.split('/')));
  if (rel.endsWith('.bat') && data.toString('latin1').replace(/\r\n/g, '').includes('\n')) {
    throw new Error(`${rel} must use Windows (CRLF) line endings.`);
  }
  files[rel] = { sha256: crypto.createHash('sha256').update(data).digest('hex'), size: data.length };
}
const pick = (test) => Object.fromEntries(Object.entries(files).filter(([rel]) => test(rel)));
const stamp = { serial: Date.now(), created: new Date().toISOString() };

function write(name, manifest) {
  const body = Buffer.from(JSON.stringify(manifest, null, 1) + '\n');
  fs.mkdirSync(RELEASE, { recursive: true });
  fs.writeFileSync(path.join(RELEASE, `${name}.json`), body);
  fs.writeFileSync(path.join(RELEASE, `${name}.sig`), crypto.sign(null, body, key).toString('base64') + '\n');
}

const translations = pick(isTranslation);
write('translations', { format: 2, part: 'translations', name: cfg.name, version: cfg.version, ...stamp, files: translations });

if (publisher) {
  write('code', { format: 2, part: 'code', name: cfg.name, version: cfg.version, ...stamp, files: pick((rel) => !isTranslation(rel)) });
  write('manifest', { format: 1, name: cfg.name, version: cfg.version, ...stamp, files });
  console.log(`release/: version ${cfg.version}, ${rels.length} files, signed (publisher).`);
} else {
  // Code outside the translations is only published with the publisher's signature.
  let signedCode = {};
  try {
    signedCode = JSON.parse(fs.readFileSync(path.join(RELEASE, 'code.json'), 'utf8')).files || {};
  } catch {}
  const waiting = Object.keys(pick((rel) => !isTranslation(rel))).filter((rel) => !signedCode[rel] || signedCode[rel].sha256 !== files[rel].sha256);
  for (const rel of Object.keys(signedCode)) if (!files[rel]) waiting.push(rel);
  console.log(`release/translations.json: ${Object.keys(translations).length} files, signed (${translator.name || 'translator'}).`);
  if (waiting.length) {
    console.log(`\n${waiting.length} other file(s) changed since the publisher last signed; players get them after the publisher signs:`);
    for (const rel of waiting.slice(0, 20)) console.log(`  ${rel}`);
  }
}
