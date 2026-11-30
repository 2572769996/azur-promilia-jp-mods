#!/usr/bin/env node
'use strict';
// Check that release/ signs exactly the files in this checkout (run by .github/workflows on every
// push to main and every pull request; also fine to run by hand).
//   node maintainer-tools/check-release.js
// For each part of the release (see core/system/signed-updates.js) it checks the signature and
// lists the files that changed since it was signed:
//   code          everything except the translations: needs the publisher's (LUK.GG) review and
//                 signature
//   translations  mods/localization/translations/**: needs a translator's (or the publisher's)
//                 signature
// Exit code 1 when something is unsigned. In GitHub Actions the result is also written as
// annotations and to the job summary; on a pull request it is a warning only, since contributors
// cannot sign: maintainers sign after merging.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const isTranslation = (rel) => rel.startsWith('mods/localization/translations/');
const inActions = process.env.GITHUB_ACTIONS === 'true';
const isPullRequest = /^pull_request/.test(process.env.GITHUB_EVENT_NAME || '');

// The published files, as sign-release.js lists them.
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
const scripts = fs.readdirSync(ROOT).filter((n) => /\.(bat|sh)$/i.test(n));
const files = {};
for (const rel of [...walk('core'), ...walk('mods'), ...scripts]) {
  files[rel] = crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, ...rel.split('/')))).digest('hex');
}

const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'core', 'config.json'), 'utf8'));
const keyOf = (b64) => crypto.createPublicKey({ key: Buffer.from(b64, 'base64'), format: 'der', type: 'spki' });
const readPart = (name) => {
  try {
    return { body: fs.readFileSync(path.join(ROOT, 'release', `${name}.json`)), sig: fs.readFileSync(path.join(ROOT, 'release', `${name}.sig`), 'utf8').trim() };
  } catch {
    return null;
  }
};
const signedWith = (part, keys) => keys.find((k) => {
  try {
    return crypto.verify(null, part.body, keyOf(k.key), Buffer.from(part.sig, 'base64'));
  } catch {
    return false;
  }
});

const publisher = { name: 'the publisher', key: cfg.publicKey };
const translators = (cfg.translationKeys || []).filter((k) => k && k.key);
const PARTS = [
  {
    name: 'code',
    title: 'Code and mods',
    scope: (rel) => !isTranslation(rel),
    keys: [publisher],
    who: 'Code and mod changes need the review and signature of the publisher (LUK.GG): node maintainer-tools/sign-release.js, then push release/.',
  },
  {
    name: 'translations',
    title: 'Translations',
    scope: isTranslation,
    keys: [publisher, ...translators],
    who: 'Translation changes need a translator\'s signature (or the publisher\'s): node maintainer-tools/update-translations.js (or sign-release.js), then push release/.',
  },
];

const problems = [];
const lines = [];
for (const p of PARTS) {
  const part = readPart(p.name);
  if (!part) {
    problems.push({ part: p, text: `release/${p.name}.json is missing.` });
    continue;
  }
  const by = signedWith(part, p.keys);
  if (!by) {
    problems.push({ part: p, text: `release/${p.name}.sig is not a valid signature by a key allowed to sign ${p.title.toLowerCase()}.` });
    continue;
  }
  const signed = JSON.parse(part.body.toString('utf8')).files || {};
  const changed = [];
  for (const [rel, sha] of Object.entries(files)) {
    if (!p.scope(rel)) continue;
    if (!signed[rel]) changed.push(`${rel} (new)`);
    else if (signed[rel].sha256 !== sha) changed.push(rel);
  }
  for (const rel of Object.keys(signed)) if (!files[rel]) changed.push(`${rel} (removed)`);
  if (Object.keys(signed).some((rel) => !p.scope(rel))) problems.push({ part: p, text: `release/${p.name}.json lists files outside its part.` });
  if (changed.length) problems.push({ part: p, text: `${changed.length} file(s) changed since ${by.name} last signed:`, files: changed });
  else lines.push(`✓ ${p.title}: signed by ${by.name}, all ${Object.keys(signed).length} files match.`);
}

for (const l of lines) console.log(l);
for (const pr of problems) {
  console.log(`✗ ${pr.part.title}: ${pr.text}`);
  for (const f of (pr.files || []).slice(0, 30)) console.log(`    ${f}`);
  if (pr.files && pr.files.length > 30) console.log(`    … and ${pr.files.length - 30} more`);
  console.log(`  ${pr.part.who}`);
}

if (inActions) {
  const level = isPullRequest ? 'warning' : 'error';
  const note = isPullRequest ? ' This is expected in a pull request: a maintainer signs after merging.' : ' Players do not get these files until then, and fresh installs fail.';
  for (const pr of problems) console.log(`::${level} title=${pr.part.title} not signed::${pr.text} ${pr.part.who}${note}`);
  if (process.env.GITHUB_STEP_SUMMARY) {
    const md = ['## Release signature', ''];
    for (const l of lines) md.push(`- ${l}`);
    for (const pr of problems) {
      md.push(`- ✗ **${pr.part.title}**: ${pr.text}`);
      for (const f of (pr.files || []).slice(0, 30)) md.push(`  - \`${f}\``);
      md.push(`  - ${pr.part.who}`);
    }
    if (problems.length) md.push('', note.trim());
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, md.join('\n') + '\n');
  }
}

if (problems.length && !(inActions && isPullRequest)) process.exitCode = 1;
