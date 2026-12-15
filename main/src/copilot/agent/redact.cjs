'use strict';

// Keeps API keys out of logs, saved conversations and error messages.
// Known secret values are replaced verbatim; common key shapes are masked
// even when the value was never registered.
const KEY_SHAPES = [
  /\bsk-ant-[A-Za-z0-9_-]{8,}/g,
  /\bfc-[A-Za-z0-9]{16,}/g, // Firecrawl (PoE2DB lookup)
  /\bsk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{16,}/g,
  /(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi,
  /(x-api-key["']?\s*[:=]\s*["']?)[A-Za-z0-9._-]{8,}/gi,
  /(api[_-]?key["']?\s*[:=]\s*["']?)[A-Za-z0-9._-]{8,}/gi,
];

function createRedactor() {
  const secrets = new Set();

  function add(value) {
    if (typeof value === 'string' && value.length >= 6) secrets.add(value);
  }

  function remove(value) {
    secrets.delete(value);
  }

  function redact(input) {
    if (input === undefined || input === null) return input;
    let s = typeof input === 'string' ? input : String(input);
    for (const v of secrets) {
      if (s.includes(v)) s = s.split(v).join('***');
    }
    for (const re of KEY_SHAPES) {
      s = s.replace(re, (m, prefix) => (typeof prefix === 'string' && m.startsWith(prefix) ? `${prefix}***` : '***'));
    }
    return s;
  }

  return { add, remove, redact };
}

module.exports = { createRedactor };
