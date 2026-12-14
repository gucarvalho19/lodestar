'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { fitJson } = require('./truncate.cjs');

const PROMPT_FILE = path.join(__dirname, 'system-prompt.md');
let cached = null;

// The system prompt is static text (no dates, no per-user data) so providers
// with prompt caching can reuse it across turns. Per-turn settings travel in
// the <app_context> block of the user message instead.
function systemPrompt() {
  if (cached === null) cached = fs.readFileSync(PROMPT_FILE, 'utf8').trim();
  return cached;
}

const MAX_CONTEXT_CHARS = 8_000;

// Settings the app understands; everything else in `context` is passed as data.
function normalizeContext(context, now = new Date()) {
  const c = context && typeof context === 'object' && !Array.isArray(context) ? context : {};
  const { mode, language, ...data } = c;
  return {
    mode: mode === 'overlay' ? 'overlay' : 'chat',
    language: typeof language === 'string' && /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})?$/.test(language) ? language : 'pt-BR',
    now: now.toISOString(),
    ...data,
  };
}

function renderAppContext(normalized, maxChars = MAX_CONTEXT_CHARS) {
  const { text } = fitJson(normalized, maxChars);
  return `<app_context>\n${text}\n</app_context>`;
}

// The user turn as the model sees it: the player notes (only on the turn
// being sent, never on history turns, so the model always sees the notes
// as they are now), the app's context block, then the player's own words.
function buildUserText(text, context, { now, maxContextChars, notesBlock } = {}) {
  const ctx = normalizeContext(context, now);
  const notes = typeof notesBlock === 'string' && notesBlock.trim() ? `${notesBlock.trim()}\n\n` : '';
  return `${notes}${renderAppContext(ctx, maxContextChars)}\n\n${String(text ?? '')}`;
}

module.exports = { systemPrompt, normalizeContext, renderAppContext, buildUserText, PROMPT_FILE };
