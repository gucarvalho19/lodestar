'use strict';

const crypto = require('node:crypto');

function randomId(prefix, bytes = 9) {
  return `${prefix}_${crypto.randomBytes(bytes).toString('base64url')}`;
}

function conversationIdNew() {
  return `c_${Date.now().toString(36)}_${crypto.randomBytes(6).toString('base64url')}`;
}

const CONVERSATION_ID_RE = /^[A-Za-z0-9_-]{1,80}$/;

function isValidConversationId(id) {
  return typeof id === 'string' && CONVERSATION_ID_RE.test(id);
}

function nowIso() {
  return new Date().toISOString();
}

// Resolves after ms, or rejects with the signal's reason when aborted.
function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const t = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      reject(signal.reason);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

// A child AbortController that also aborts when the parent does.
function linkedController(parent) {
  const ctl = new AbortController();
  if (!parent) return { ctl, unlink: () => {} };
  if (parent.aborted) {
    ctl.abort(parent.reason);
    return { ctl, unlink: () => {} };
  }
  const onAbort = () => ctl.abort(parent.reason);
  parent.addEventListener('abort', onAbort, { once: true });
  return { ctl, unlink: () => parent.removeEventListener('abort', onAbort) };
}

function clip(text, max) {
  const s = String(text ?? '');
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

module.exports = {
  randomId,
  conversationIdNew,
  isValidConversationId,
  nowIso,
  sleep,
  linkedController,
  clip,
};
