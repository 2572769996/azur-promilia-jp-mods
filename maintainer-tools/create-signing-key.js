#!/usr/bin/env node
'use strict';
// Create the publisher's Ed25519 signing key (once).
//   node maintainer-tools/create-signing-key.js
// The private key is written OUTSIDE the repository (default ~/.luk-mods/signing-key.pem, or
// $LUKMODS_SIGNING_KEY). Keep it safe and never commit it: anyone holding it can publish code that
// every installed copy of the mods will accept. The public key is written into core/config.json.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { keyFile } = require('./signing-key-path');

const ROOT = path.join(__dirname, '..');
if (fs.existsSync(keyFile)) {
  console.error(`A signing key already exists at ${keyFile}. Delete it first if you really want a new one`);
  console.error('(installed copies of the mods only accept updates signed with the key they were installed with).');
  process.exit(1);
}
const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
fs.mkdirSync(path.dirname(keyFile), { recursive: true });
fs.writeFileSync(keyFile, privateKey.export({ format: 'pem', type: 'pkcs8' }), { mode: 0o600 });
const pub = publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
const cfgFile = path.join(ROOT, 'core', 'config.json');
const cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
cfg.publicKey = pub;
fs.writeFileSync(cfgFile, JSON.stringify(cfg, null, 1) + '\n');
console.log(`Private key: ${keyFile}  (keep it secret, back it up)`);
console.log(`Public key written to core/config.json: ${pub}`);
