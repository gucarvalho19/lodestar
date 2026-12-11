'use strict';
/**
 * How the app names itself: product name, GitHub repository and the User-Agent of its own requests (product, version and
 * the project page, never a browser name). Single place for the project address: the updater (releases), the PoB import
 * and the trade client take it from here.
 * Pure Node.js (no Electron), so the PoB import and the scripts can use it too.
 */
const { version } = require('../../../package.json');

/** Product name; also the start of the EXE names published in the releases (Lodestar-<version>-instalador.exe). */
const PRODUCT_NAME = 'Lodestar';
/** GitHub repository (owner/name): the releases the updater checks and the project page. */
const PROJECT_REPO = 'gucarvalho19/lodestar';

const APP_USER_AGENT = `${PRODUCT_NAME}/${version} (+https://github.com/${PROJECT_REPO})`;

module.exports = { PRODUCT_NAME, PROJECT_REPO, APP_USER_AGENT };
