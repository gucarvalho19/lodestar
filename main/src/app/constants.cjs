'use strict';
const path = require('node:path');
const { app } = require('electron');

// The installed app never loads its windows from another address.
const DEV_URL = app.isPackaged ? '' : process.env.ELECTRON_DEV_URL || '';

const PRELOAD = path.join(__dirname, '..', 'preload.cjs');
const RENDERER_DIR = path.join(__dirname, '..', '..', '..', 'dist', 'lodestar', 'browser');

module.exports = { DEV_URL, PRELOAD, RENDERER_DIR };
