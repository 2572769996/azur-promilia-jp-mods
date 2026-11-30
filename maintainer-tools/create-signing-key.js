#!/usr/bin/env node
'use strict';
// Signing keys (Ed25519). Private keys stay OUTSIDE the repository (default
// ~/.luk-mods/signing-key.pem, or $LUKMODS_SIGNING_KEY): never commit or share them.
//
//   node maintainer-tools/create-signing-key.js
//       The publisher's key (once). Anyone holding it can publish code that every installed copy
//       of the mods accepts. Its public key is written into core/config.json (publicKey).
//
//   node maintainer-tools/create-signing-key.js --translator
//       A translator's key. It can only sign mods/localization/translations/**. Prints the public
//       key: send that line (and only that) to the publisher.
//
//   node maintainer-tools/create-signing-key.js --add-translator <name> <public key>
//       Publisher: trust a translator's public key (core/config.json translationKeys). It takes
//       effect with the next release you sign. To revoke a key, remove its entry and sign again.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { keyFile } = require('./signing-key-path');

const ROOT = path.join(__dirname, '..');
const cfgFile = path.join(ROOT, 'core', 'config.json');
const readCfg = () => JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
const writeCfg = (cfg) => fs.writeFileSync(cfgFile, JSON.stringify(cfg, null, 1) + '\n');
const [mode, ...args] = process.argv.slice(2);

if (mode === '--add-translator') {
  const [name, key] = args;
  if (!name || !key) throw new Error('usage: node maintainer-tools/create-signing-key.js --add-translator <name> <public key>');
  const pub = crypto.createPublicKey({ key: Buffer.from(key, 'base64'), format: 'der', type: 'spki' });
  if (pub.asymmetricKeyType !== 'ed25519') throw new Error('That is not an Ed25519 public key.');
  const cfg = readCfg();
  if (key === cfg.publicKey) throw new Error('That is the publisher key.');
  cfg.translationKeys = (cfg.translationKeys || []).filter((k) => k.key !== key && k.name !== name);
  cfg.translationKeys.push({ name, key });
  writeCfg(cfg);
  console.log(`Added translator key "${name}" to core/config.json. Sign a release to publish it: node maintainer-tools/sign-release.js`);
  process.exit(0);
}
if (mode && mode !== '--translator') throw new Error(`Unknown option ${mode}.`);

if (fs.existsSync(keyFile)) {
  console.error(`A signing key already exists at ${keyFile}. Delete it first if you really want a new one`);
  console.error('(installed copies of the mods only accept updates signed with the keys they know).');
  process.exit(1);
}
const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
fs.mkdirSync(path.dirname(keyFile), { recursive: true });
fs.writeFileSync(keyFile, privateKey.export({ format: 'pem', type: 'pkcs8' }), { mode: 0o600 });
const pub = publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
console.log(`Private key: ${keyFile}  (keep it secret, back it up, never share it)`);
if (mode === '--translator') {
  console.log('\nYour public key. Send this line to the publisher:\n');
  console.log(`  ${pub}\n`);
} else {
  const cfg = readCfg();
  cfg.publicKey = pub;
  writeCfg(cfg);
  console.log(`Public key written to core/config.json: ${pub}`);
}
