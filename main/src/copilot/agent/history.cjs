'use strict';

const { buildUserText } = require('./system-prompt.cjs');
const { clipText, safeStringify } = require('./truncate.cjs');
const { clip } = require('./util.cjs');

// History policy (predictable, no model call involved):
// 1. Group stored messages into turns (a player message and the answer to it).
// 2. Keep at most limits.historyMaxTurns of the most recent turns.
// 3. Drop the oldest kept turns until the estimate fits limits.historyMaxChars
//    (the most recent turn is always kept).
// 4. Old tool results are cut to limits.historyToolResultChars and old app
//    context to limits.historyContextChars.
// 5. Dropped turns become one digest line listing what the player asked.
function selectHistory(messages, limits) {
  const turns = [];
  for (const m of messages || []) {
    if (m.role === 'user') turns.push({ user: m, assistant: null });
    else if (m.role === 'assistant' && turns.length && !turns[turns.length - 1].assistant) turns[turns.length - 1].assistant = m;
  }
  let kept = limits.historyMaxTurns > 0 ? turns.slice(-limits.historyMaxTurns) : [];
  let dropped = turns.slice(0, turns.length - kept.length);

  const size = (t) => estimateTurnChars(t, limits);
  let total = kept.reduce((n, t) => n + size(t), 0);
  while (kept.length > 1 && total > limits.historyMaxChars) {
    const first = kept.shift();
    total -= size(first);
    dropped = [...dropped, first];
  }

  let digest = null;
  if (dropped.length) {
    const asks = dropped
      .slice(-10)
      .map((t, i) => `${i + 1}) "${clip(String(t.user.text || '').replace(/\s+/g, ' '), 160)}"`)
      .join(' ');
    digest = `[${dropped.length} older turn(s) of this conversation were left out to save space. Among them the player asked: ${asks}]`;
  }
  return { turns: kept, digest, droppedTurns: dropped.length };
}

function estimateTurnChars(turn, limits) {
  let n = String(turn.user.text || '').length + Math.min(limits.historyContextChars, safeStringify(turn.user.context || {}).length) + 200;
  for (const p of turn.assistant?.parts || []) {
    if (p.type === 'text') n += p.text.length;
    else n += Math.min(String(p.result || '').length, limits.historyToolResultChars) + safeStringify(p.args).length + 60;
  }
  return n;
}

function historyUserText(user, limits) {
  return buildUserText(user.text, user.context, {
    now: user.createdAt ? new Date(user.createdAt) : new Date(),
    maxContextChars: Math.max(200, limits.historyContextChars),
  });
}

function toolNote(p, limits) {
  const status = p.ok ? 'ok' : `error ${p.code || ''}`.trim();
  return `(Earlier I used the tool ${p.name} ${clip(safeStringify(p.args), 300)}; result ${status}: ${clipText(p.result || '', limits.historyToolResultChars)})`;
}

function sanitizeId(id, used) {
  let s = String(id || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 60) || 'tc';
  let candidate = s;
  let i = 1;
  while (used.has(candidate)) candidate = `${s}_${i++}`;
  used.add(candidate);
  return candidate;
}

// Splits an assistant message into model steps: each step is the text and
// tool calls of one model response, followed by the tool results.
function stepsOf(assistant) {
  const steps = [];
  let cur = { text: '', calls: [] };
  for (const p of assistant?.parts || []) {
    if (p.type === 'text') {
      if (cur.calls.length) {
        steps.push(cur);
        cur = { text: '', calls: [] };
      }
      cur.text += p.text;
    } else if (p.type === 'tool_call') cur.calls.push(p);
  }
  if (cur.text.trim() || cur.calls.length) steps.push(cur);
  return steps;
}

// Anthropic Messages API format. Tool calls to tools that still exist are
// replayed as tool_use/tool_result pairs; others become text notes.
function toAnthropicMessages(selection, limits, toolNames) {
  const out = [];
  const used = new Set();
  selection.turns.forEach((turn, idx) => {
    let userText = historyUserText(turn.user, limits);
    if (idx === 0 && selection.digest) userText = `${selection.digest}\n\n${userText}`;
    out.push({ role: 'user', content: [{ type: 'text', text: userText }] });
    for (const step of stepsOf(turn.assistant)) {
      const content = [];
      const results = [];
      let notes = '';
      for (const call of step.calls) {
        if (!toolNames.has(call.name)) notes += `\n${toolNote(call, limits)}`;
      }
      const text = (step.text + notes).trim();
      if (text) content.push({ type: 'text', text });
      for (const call of step.calls) {
        if (!toolNames.has(call.name)) continue;
        const id = sanitizeId(call.id, used);
        content.push({ type: 'tool_use', id, name: call.name, input: call.args && !call.args._raw ? call.args : {} });
        results.push({
          type: 'tool_result',
          tool_use_id: id,
          content: clipText(call.result || '', limits.historyToolResultChars),
          ...(call.ok ? {} : { is_error: true }),
        });
      }
      if (content.length) out.push({ role: 'assistant', content });
      if (results.length) out.push({ role: 'user', content: results });
    }
  });
  if (!selection.turns.length && selection.digest) out.push({ role: 'user', content: [{ type: 'text', text: selection.digest }] });
  return out;
}

// OpenAI Chat Completions format.
function toOpenAIMessages(selection, limits, toolNames) {
  const out = [];
  const used = new Set();
  selection.turns.forEach((turn, idx) => {
    let userText = historyUserText(turn.user, limits);
    if (idx === 0 && selection.digest) userText = `${selection.digest}\n\n${userText}`;
    out.push({ role: 'user', content: userText });
    for (const step of stepsOf(turn.assistant)) {
      let notes = '';
      for (const call of step.calls) if (!toolNames.has(call.name)) notes += `\n${toolNote(call, limits)}`;
      const text = (step.text + notes).trim();
      const calls = step.calls.filter((c) => toolNames.has(c.name)).map((c) => ({ c, id: sanitizeId(c.id, used) }));
      if (!text && !calls.length) continue;
      const msg = { role: 'assistant', content: text || null };
      if (calls.length) {
        msg.tool_calls = calls.map(({ c, id }) => ({
          id,
          type: 'function',
          function: { name: c.name, arguments: safeStringify(c.args && !c.args._raw ? c.args : {}) },
        }));
      }
      out.push(msg);
      for (const { c, id } of calls) {
        out.push({ role: 'tool', tool_call_id: id, content: clipText(c.result || '', limits.historyToolResultChars) });
      }
    }
  });
  if (!selection.turns.length && selection.digest) out.push({ role: 'user', content: selection.digest });
  return out;
}

// Plain-text transcript, for providers that take a single prompt (Claude Code CLI).
function toTranscript(selection, limits) {
  if (!selection.turns.length && !selection.digest) return '';
  const lines = [
    '<conversation_history>',
    'Earlier turns of this conversation, oldest first. Numbers in them may be outdated; call the tools again for current values.',
  ];
  if (selection.digest) lines.push(selection.digest);
  for (const turn of selection.turns) {
    lines.push('', '--- player ---', historyUserText(turn.user, limits));
    const steps = stepsOf(turn.assistant);
    if (!steps.length) continue;
    lines.push('', '--- you (assistant) ---');
    for (const step of steps) {
      if (step.text.trim()) lines.push(step.text.trim());
      for (const call of step.calls) lines.push(toolNote(call, limits));
    }
  }
  lines.push('</conversation_history>');
  return lines.join('\n');
}

module.exports = { selectHistory, toAnthropicMessages, toOpenAIMessages, toTranscript, stepsOf, sanitizeId, toolNote };
