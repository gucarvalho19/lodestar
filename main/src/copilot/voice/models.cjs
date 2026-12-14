'use strict';
// Finds faster-whisper (CTranslate2) model folders already on disk. Never downloads: a missing model is reported
// with the command that fetches it, so the player decides where the ~1.6 GB go.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

/** Short names -> Hugging Face repos with CTranslate2 weights. */
const KNOWN_MODELS = Object.freeze({
  'large-v3-turbo': 'mobiuslabsgmbh/faster-whisper-large-v3-turbo',
  'large-v3': 'Systran/faster-whisper-large-v3',
  medium: 'Systran/faster-whisper-medium',
  small: 'Systran/faster-whisper-small',
  base: 'Systran/faster-whisper-base',
});

/** Hugging Face cache folders, in the order the huggingface_hub library itself would use, plus the app's own. */
function hubDirs({ env = process.env, dataDir, home = os.homedir() } = {}) {
  const dirs = [];
  if (env.HF_HUB_CACHE) dirs.push(env.HF_HUB_CACHE);
  if (env.HF_HOME) dirs.push(path.join(env.HF_HOME, 'hub'));
  dirs.push(path.join(home, '.cache', 'huggingface', 'hub'));
  if (dataDir) dirs.push(path.join(dataDir, 'copilot', 'models'));
  return [...new Set(dirs)];
}

const hasModel = (dir, fsx) => {
  try {
    return fsx.statSync(path.join(dir, 'model.bin')).isFile();
  } catch {
    return false;
  }
};

/**
 * Resolves a model spec (absolute folder, known short name or "org/repo") to a folder with model.bin.
 * Returns { path, repo, source } or null.
 */
function resolveModel(spec, opts = {}) {
  const fsx = opts.fs || fs;
  const s = String(spec || '').trim();
  if (!s) return null;
  if (path.isAbsolute(s)) return hasModel(s, fsx) ? { path: s, repo: null, source: 'path' } : null;
  const repo = KNOWN_MODELS[s] || (s.includes('/') ? s : null);
  const dirs = hubDirs(opts);
  if (repo) {
    const cacheName = `models--${repo.replace('/', '--')}`;
    for (const hub of dirs) {
      const snaps = path.join(hub, cacheName, 'snapshots');
      let entries = [];
      try {
        entries = fsx.readdirSync(snaps);
      } catch {
        continue;
      }
      // Newest snapshot first (refs/main is not always there in copied caches).
      const found = entries
        .map((e) => path.join(snaps, e))
        .filter((d) => hasModel(d, fsx))
        .map((d) => ({ d, t: fsx.statSync(path.join(d, 'model.bin')).mtimeMs }))
        .sort((a, b) => b.t - a.t)[0];
      if (found) return { path: found.d, repo, source: hub };
    }
  }
  // A plain folder named after the spec inside the app's model folder (manual download).
  if (opts.dataDir) {
    const plain = path.join(opts.dataDir, 'copilot', 'models', s.replace(/[\\/]/g, '--'));
    if (hasModel(plain, fsx)) return { path: plain, repo, source: 'app' };
  }
  return null;
}

/** The command that downloads a known model into the Hugging Face cache (shown to the player, never run by the app). */
function downloadHint(spec) {
  const repo = KNOWN_MODELS[spec] || (String(spec).includes('/') ? spec : null);
  if (!repo) return null;
  return `uvx --from huggingface_hub hf download ${repo}`;
}

module.exports = { KNOWN_MODELS, hubDirs, resolveModel, downloadHint };
