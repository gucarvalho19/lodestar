'use strict';
/** Paths and constants used across the main process. */
const path = require('node:path');

const DEV_URL = process.env.ELECTRON_DEV_URL || '';

const PRELOAD = path.join(__dirname, '..', 'preload.cjs');
/** Built interface (Angular). */
const RENDERER_DIR = path.join(__dirname, '..', '..', '..', 'dist', 'lodestar', 'browser');

/**
 * Step of the loop that drags the overlays (and the OBS cursor). On Windows the Node clock moves in ~15.6 ms steps:
 * asking for 16 ms becomes ~31 ms (about 30 fps); 8 ms gives ~64 (60 fps). The window only moves when the cursor does.
 */
const DRAG_MS = 8;

module.exports = { DEV_URL, PRELOAD, RENDERER_DIR, DRAG_MS };
