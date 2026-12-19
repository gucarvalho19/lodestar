'use strict';
const path = require('node:path');
const { app } = require('electron');

// The installed app never loads its windows from another address.
const DEV_URL = app.isPackaged ? '' : process.env.ELECTRON_DEV_URL || '';

const PRELOAD = path.join(__dirname, '..', 'preload.cjs');
// The built interface (ui/, Vite): `npm run build` writes it and electron-builder packs it.
const RENDERER_DIR = path.join(__dirname, '..', '..', '..', 'ui', 'dist');

module.exports = { DEV_URL, PRELOAD, RENDERER_DIR };
