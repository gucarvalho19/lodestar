'use strict';

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { isValidConversationId } = require('./util.cjs');
const { CopilotError } = require('../errors.cjs');

// Conversations live in <dataDir>/copilot/conversations/<id>.json, one file
// each, written atomically (temp file + rename). Writes to the same file are
// serialized.
function createConversationStore({ dataDir, log }) {
  if (!dataDir) throw new CopilotError('BAD_CONFIG', 'dataDir is required');
  const dir = path.join(dataDir, 'copilot', 'conversations');
  const chains = new Map();

  function fileFor(id) {
    if (!isValidConversationId(id)) throw new CopilotError('BAD_ID', 'invalid conversation id');
    return path.join(dir, `${id}.json`);
  }

  async function load(id) {
    let raw;
    try {
      raw = await fsp.readFile(fileFor(id), 'utf8');
    } catch (err) {
      if (err.code === 'ENOENT') return null;
      throw err;
    }
    try {
      const conv = JSON.parse(raw);
      if (!conv || conv.id !== id || !Array.isArray(conv.messages)) throw new Error('bad shape');
      return conv;
    } catch {
      log?.warn?.(`[copilot] conversa ${id} ilegível; ignorada`);
      return null;
    }
  }

  function save(conv) {
    const file = fileFor(conv.id);
    const prev = chains.get(conv.id) || Promise.resolve();
    const next = prev
      .catch(() => {})
      .then(() => writeAtomic(file, `${JSON.stringify(conv, null, 2)}\n`));
    chains.set(conv.id, next);
    next.finally(() => {
      if (chains.get(conv.id) === next) chains.delete(conv.id);
    }).catch(() => {});
    return next;
  }

  async function list() {
    let names;
    try {
      names = await fsp.readdir(dir);
    } catch (err) {
      if (err.code === 'ENOENT') return [];
      throw err;
    }
    const out = [];
    for (const name of names) {
      if (!name.endsWith('.json')) continue;
      const id = name.slice(0, -5);
      if (!isValidConversationId(id)) continue;
      const conv = await load(id);
      if (!conv) continue;
      out.push({
        id: conv.id,
        title: conv.title || '',
        createdAt: conv.createdAt,
        updatedAt: conv.updatedAt,
        messageCount: conv.messages.length,
        provider: conv.lastProvider || null,
        mode: conversationMode(conv),
      });
    }
    out.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
    return out;
  }

  async function remove(id) {
    const file = fileFor(id);
    await (chains.get(id) || Promise.resolve()).catch(() => {});
    try {
      await fsp.unlink(file);
      return true;
    } catch (err) {
      if (err.code === 'ENOENT') return false;
      throw err;
    }
  }

  return { dir, load, save, list, remove };
}

const DEFAULT_MODE = 'chat';
const MODE_RE = /^[a-z][a-z0-9_-]{0,31}$/;

function cleanMode(value) {
  return typeof value === 'string' && MODE_RE.test(value) ? value : null;
}

// Where the conversation was opened: the `context.mode` of the player's first
// message ('chat', 'overlay', ...). The agent writes it in `conv.mode` when the
// conversation is created; older files only have it in the stored context of
// that message, which may have been cut to a preview. No mode at all (CLI,
// tests, a caller that sends no context) counts as a chat.
function conversationMode(conv) {
  const own = cleanMode(conv?.mode);
  if (own) return own;
  const first = Array.isArray(conv?.messages) ? conv.messages.find((m) => m && m.role === 'user') : null;
  const context = first?.context;
  if (!context || typeof context !== 'object') return DEFAULT_MODE;
  const stored = cleanMode(context.mode);
  if (stored) return stored;
  if (context._truncated && typeof context.preview === 'string') {
    const m = /"mode"\s*:\s*"([^"]{1,32})"/.exec(context.preview);
    return cleanMode(m?.[1]) || DEFAULT_MODE;
  }
  return DEFAULT_MODE;
}

async function writeAtomic(file, text) {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  await fsp.writeFile(tmp, text, 'utf8');
  // On Windows a rename can fail for a moment while another process (an
  // antivirus scan, an indexer) holds the target open.
  for (let attempt = 0; ; attempt++) {
    try {
      await fsp.rename(tmp, file);
      return;
    } catch (err) {
      if (attempt >= 5 || !['EPERM', 'EACCES', 'EBUSY'].includes(err.code)) {
        fs.rmSync(tmp, { force: true });
        throw err;
      }
      await new Promise((r) => setTimeout(r, 40 * (attempt + 1)));
    }
  }
}

module.exports = { createConversationStore, writeAtomic, conversationMode, cleanMode, DEFAULT_MODE };
