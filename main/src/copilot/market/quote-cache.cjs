'use strict';
/**
 * Memory + disk cache of provider answers (one JSON file per key under <dataDir>/copilot/market/cache), each with the time
 * it was fetched. Age decides fresh/stale; stale data is still served (with a warning) when the network fails.
 */
const path = require('node:path');
const crypto = require('node:crypto');
const fs = require('node:fs');
const { readJson, writeJsonAtomic } = require('../knowledge/json-store.cjs');

const FORMAT = 1;
const MAX_FILES = 200;

function createQuoteCache({ dir, now = () => Date.now(), log = () => {} }) {
  const mem = new Map();

  function file(key) {
    const slug = key.replace(/[^a-z0-9]+/gi, '-').slice(0, 60);
    const h = crypto.createHash('sha1').update(key).digest('hex').slice(0, 10);
    return dir ? path.join(dir, `${slug}-${h}.json`) : null;
  }

  /** { value, fetched_at, made_at, age_ms } or null. */
  function get(key) {
    let hit = mem.get(key);
    if (!hit && dir) {
      const disk = readJson(file(key));
      if (disk && disk.v === FORMAT && disk.key === key && Number.isFinite(disk.fetched_at)) {
        hit = { value: disk.value, fetched_at: disk.fetched_at, made_at: disk.made_at ?? disk.fetched_at };
        mem.set(key, hit);
      }
    }
    return hit ? { ...hit, age_ms: Math.max(0, now() - hit.fetched_at) } : null;
  }

  function set(key, value, { fetched_at = now(), made_at } = {}) {
    const hit = { value, fetched_at, made_at: made_at ?? fetched_at };
    mem.set(key, hit);
    if (!dir) return;
    try {
      writeJsonAtomic(file(key), { v: FORMAT, key, ...hit });
      prune();
    } catch (err) {
      log('mercado: cache não gravado', { msg: err.message });
    }
  }

  function prune() {
    let names;
    try {
      names = fs.readdirSync(dir).filter((n) => n.endsWith('.json'));
    } catch {
      return;
    }
    if (names.length <= MAX_FILES) return;
    const stats = names.map((n) => [n, fs.statSync(path.join(dir, n)).mtimeMs]).sort((a, b) => a[1] - b[1]);
    for (const [n] of stats.slice(0, names.length - MAX_FILES)) {
      try {
        fs.unlinkSync(path.join(dir, n));
      } catch {
        /* next time */
      }
    }
  }

  return { get, set, file };
}

module.exports = { createQuoteCache };
