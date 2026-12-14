'use strict';
/**
 * Plain JSON/text files under the copilot data folder (<dataDir>/copilot), written atomically (temp file + rename).
 * Exposed to every tool group as services.store; each front keeps its files in its own subfolder
 * (builds/ and config.json belong to the core front).
 * Pure Node.js (no Electron).
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { CopilotError, CODES } = require('../errors.cjs');

function atomicWrite(file, data) {
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = path.join(dir, `.${path.basename(file)}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`);
  try {
    fs.writeFileSync(tmp, data);
    fs.renameSync(tmp, file);
  } catch (err) {
    try {
      fs.rmSync(tmp, { force: true });
    } catch {
      /* ignore */
    }
    throw err;
  }
  return file;
}

function createJsonStore({ dir, log = () => {} } = {}) {
  if (!dir) throw new CopilotError(CODES.INVALID_ARGS, 'createJsonStore needs a directory.');
  const root = path.resolve(dir);
  fs.mkdirSync(root, { recursive: true });

  /** Resolves a relative path inside the store; refuses anything that escapes it. */
  function resolve(...parts) {
    const target = path.resolve(root, ...parts.map((p) => String(p)));
    const rel = path.relative(root, target);
    if (rel.startsWith('..') || path.isAbsolute(rel)) {
      throw new CopilotError(CODES.INVALID_ARGS, `Path escapes the copilot data folder: ${parts.join('/')}`);
    }
    return target;
  }

  function readText(rel, fallback = null) {
    try {
      return fs.readFileSync(resolve(rel), 'utf8');
    } catch (err) {
      if (err?.code === 'ENOENT') return fallback;
      throw err;
    }
  }

  function readJson(rel, fallback = null) {
    const text = readText(rel, null);
    if (text === null) return fallback;
    try {
      return JSON.parse(text);
    } catch (err) {
      log('copilot store: unreadable JSON', { file: rel, error: String(err?.message || err) });
      return fallback;
    }
  }

  return {
    dir: root,
    resolve,
    exists: (rel) => fs.existsSync(resolve(rel)),
    readText,
    readJson,
    writeText: (rel, text) => atomicWrite(resolve(rel), String(text)),
    writeJson: (rel, value) => atomicWrite(resolve(rel), JSON.stringify(value, null, 2) + '\n'),
    remove: (rel) => fs.rmSync(resolve(rel), { recursive: true, force: true }),
    list(relDir = '.') {
      try {
        return fs.readdirSync(resolve(relDir));
      } catch (err) {
        if (err?.code === 'ENOENT') return [];
        throw err;
      }
    },
  };
}

module.exports = { createJsonStore, atomicWrite };
