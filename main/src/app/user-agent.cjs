'use strict';
/**
 * How the app names itself in its own requests: product, version and the project page, never a browser name.
 * Pure Node.js (no Electron), so the PoB import can use it too.
 */
const { version } = require('../../../package.json');

const APP_USER_AGENT = `Lodestar/${version} (+https://github.com/gucarvalho19/lodestar)`;

module.exports = { APP_USER_AGENT };
