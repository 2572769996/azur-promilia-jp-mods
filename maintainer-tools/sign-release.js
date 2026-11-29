#!/usr/bin/env node
'use strict';
// Write and sign release/manifest.json: every file players can download, with its SHA-256 and size.
//   node maintainer-tools/sign-release.js
// Run it after changing anything under core/ or mods/, then commit release/ together with those
// changes. Installed copies only use files that match a manifest signed with your key.
// Published: core/**, mods/** (except master.csv and todo/ folders), the top-level .bat/.sh scripts.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { keyFile } = require('./signing-key-path');

const ROOT = path.join(__dirname, '..');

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
const manifest = { format: 1, name: cfg.name, version: cfg.version, serial: Date.now(), created: new Date().toISOString(), files };
const body = Buffer.from(JSON.stringify(manifest, null, 1) + '\n');
const key = crypto.createPrivateKey(fs.readFileSync(keyFile));
const sig = crypto.sign(null, body, key).toString('base64');
const pub = crypto.createPublicKey(key).export({ format: 'der', type: 'spki' }).toString('base64');
if (pub !== cfg.publicKey) throw new Error('The signing key does not match the public key in core/config.json.');
fs.mkdirSync(path.join(ROOT, 'release'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'release', 'manifest.json'), body);
fs.writeFileSync(path.join(ROOT, 'release', 'manifest.sig'), sig + '\n');
console.log(`release/manifest.json: version ${cfg.version}, ${rels.length} files, signed.`);
