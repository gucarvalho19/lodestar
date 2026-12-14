'use strict';
/**
 * Text helpers for search and for what goes back to the model.
 * Game and guide text is DATA: it is normalized for matching and trimmed for size, never interpreted or executed.
 */

/** Lowercase, no accents, PoB markup "[Tag|Shown]" reduced to the shown word, only letters/digits/spaces. */
function norm(s) {
  return String(s ?? '')
    .replace(/\[([^\]|]*)\|([^\]]*)\]/g, '$2')
    .replace(/\[([^\]]*)\]/g, '$1')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/['\u2019]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9%+#]+/g, ' ')
    .trim();
}

const STOP = new Set(['the', 'of', 'a', 'an', 'to', 'and', 'or', 'de', 'da', 'do', 'das', 'dos', 'e', 'o', 'as', 'os', 'em', 'com', 'para', 'por', 'um', 'uma', 'is', 'in', 'on', 'for', 'with']);

function tokens(s) {
  return norm(s)
    .split(' ')
    .filter((t) => t && !STOP.has(t));
}

/** Control characters out, whitespace collapsed, at most `max` characters (with an ellipsis). */
function clip(s, max = 300) {
  const t = String(s ?? '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

/** PoB/ninja markup "[Tag|Shown]" -> "Shown"; keeps line breaks. */
function plain(s) {
  return String(s ?? '')
    .replace(/\[([^\]|]*)\|([^\]]*)\]/g, '$2')
    .replace(/\[([^\]]*)\]/g, '$1')
    .replace(/\{[^}]*\}/g, '')
    .replace(/\r\n?/g, '\n');
}

module.exports = { norm, tokens, clip, plain };
