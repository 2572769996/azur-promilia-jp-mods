'use strict';
// Where the publisher's private signing key lives (never inside the repository).
const os = require('os');
const path = require('path');

module.exports = { keyFile: process.env.LUKMODS_SIGNING_KEY || path.join(os.homedir(), '.luk-mods', 'signing-key.pem') };
