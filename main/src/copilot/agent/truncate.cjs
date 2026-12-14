'use strict';

// Fits a tool result into maxChars of JSON text. It first shortens long
// arrays and strings, keeping the JSON valid and leaving markers where data
// was cut; only if that is not enough does it cut the text itself.
// Returns { text, truncated, originalChars }.
function fitJson(value, maxChars) {
  const full = safeStringify(value);
  if (full.length <= maxChars) return { text: full, truncated: false, originalChars: full.length };

  const steps = [
    { items: 50, chars: 4000 },
    { items: 20, chars: 1500 },
    { items: 8, chars: 600 },
    { items: 3, chars: 200 },
  ];
  for (const step of steps) {
    const shrunk = shrink(value, step, 0);
    const wrapped = {
      _truncated: `Result cut by the app from ${full.length} characters; lists and long texts were shortened. Ask for a narrower query if you need the rest.`,
      data: shrunk,
    };
    const text = safeStringify(wrapped);
    if (text.length <= maxChars) return { text, truncated: true, originalChars: full.length };
  }
  const note = `\n[_truncated: result cut by the app from ${full.length} to ${maxChars} characters; the JSON above is incomplete]`;
  const keep = Math.max(0, maxChars - note.length);
  return { text: full.slice(0, keep) + note, truncated: true, originalChars: full.length };
}

function shrink(v, step, depth) {
  if (depth > 40) return '[nested too deep]';
  if (typeof v === 'string') {
    return v.length > step.chars ? `${v.slice(0, step.chars)}… [+${v.length - step.chars} chars]` : v;
  }
  if (Array.isArray(v)) {
    const kept = v.slice(0, step.items).map((x) => shrink(x, step, depth + 1));
    if (v.length > step.items) kept.push(`[+${v.length - step.items} more items]`);
    return kept;
  }
  if (v && typeof v === 'object') {
    const out = {};
    for (const [k, x] of Object.entries(v)) out[k] = shrink(x, step, depth + 1);
    return out;
  }
  return v;
}

function safeStringify(value) {
  if (value === undefined) return 'null';
  try {
    const seen = new WeakSet();
    return JSON.stringify(value, (k, v) => {
      if (typeof v === 'bigint') return v.toString();
      if (v && typeof v === 'object') {
        if (seen.has(v)) return '[circular]';
        seen.add(v);
      }
      return v;
    }) ?? 'null';
  } catch {
    return JSON.stringify(String(value));
  }
}

function clipText(text, maxChars) {
  const s = String(text ?? '');
  if (s.length <= maxChars) return s;
  const note = ` …[cut: ${s.length - maxChars} more chars]`;
  return s.slice(0, Math.max(0, maxChars - note.length)) + note;
}

module.exports = { fitJson, safeStringify, clipText };
