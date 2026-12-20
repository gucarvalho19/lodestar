'use strict';
/**
 * PoB2 build XML helpers for the copilot (pure, no engine): export code, saved PlayerStat values, Configuration
 * inputs, and writing an item into a slot of the active item set. Reading skills/tree/items reuses
 * main/src/pob/pob-build-data.cjs.
 */
const zlib = require('node:zlib');
const { CopilotError, CODES } = require('../errors.cjs');

const MAX_XML_BYTES = 20 * 1024 * 1024;

function decodeXml(val) {
  return String(val || '')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (_m, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_m, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&amp;/g, '&');
}

function escapeXmlText(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeXmlAttr(text) {
  return escapeXmlText(text).replace(/"/g, '&quot;');
}

function attrsOf(text) {
  const out = {};
  for (const m of String(text || '').matchAll(/([A-Za-z_][\w:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) out[m[1]] = decodeXml(m[2] ?? m[3] ?? '');
  return out;
}

/** PoB's share code: zlib deflate, base64 with - and _ (what PoB2 "Export > Generate" produces). */
function encodePobCode(xml) {
  return zlib.deflateSync(Buffer.from(String(xml || ''), 'utf8'), { level: 9 }).toString('base64').replace(/\+/g, '-').replace(/\//g, '_');
}

function decodePobCode(code) {
  let s = String(code || '').replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
  if (!s || !/^[A-Za-z0-9+/=]+$/.test(s)) throw new CopilotError(CODES.IMPORT_FAILED, 'Invalid PoB code characters.');
  s += '='.repeat((4 - (s.length % 4)) % 4);
  try {
    return zlib.inflateSync(Buffer.from(s, 'base64'), { maxOutputLength: MAX_XML_BYTES }).toString('utf8');
  } catch (err) {
    throw new CopilotError(CODES.IMPORT_FAILED, `PoB code could not be decompressed: ${err?.message || err}`);
  }
}

/** Stats PoB wrote when the build was last saved (<PlayerStat stat value/>): the PoB GUI's own sidebar numbers. */
function parsePlayerStats(xml) {
  const out = {};
  for (const m of String(xml || '').matchAll(/<PlayerStat\b([^>]*?)\/?>/g)) {
    const a = attrsOf(m[1]);
    const n = Number(a.value);
    if (a.stat && Number.isFinite(n)) out[a.stat] = n;
  }
  return out;
}

function parseBuildAttrs(xml) {
  const m = String(xml || '').match(/<Build\b([^>]*)>/);
  return m ? attrsOf(m[1]) : {};
}

/** Inputs of the active Configuration set: { name: boolean|number|string }. */
function parseConfigInputs(xml) {
  const text = String(xml || '');
  const cfg = text.match(/<Config\b([^>]*)>([\s\S]*?)<\/Config>/);
  if (!cfg) return {};
  const active = attrsOf(cfg[1]).activeConfigSet || '1';
  let body = cfg[2];
  const sets = [...body.matchAll(/<ConfigSet\b([^>]*)>([\s\S]*?)<\/ConfigSet>/g)];
  if (sets.length) {
    const hit = sets.find((s) => attrsOf(s[1]).id === active) || sets[0];
    body = hit[2];
  }
  const out = {};
  for (const m of body.matchAll(/<Input\b([^>]*?)\/?>/g)) {
    const a = attrsOf(m[1]);
    if (!a.name) continue;
    if (a.boolean !== undefined) out[a.name] = a.boolean === 'true';
    else if (a.number !== undefined && Number.isFinite(Number(a.number))) out[a.name] = Number(a.number);
    else if (a.string !== undefined) out[a.name] = a.string;
  }
  return out;
}

/** Title of the custom modifier block that holds hypothetical modifiers of a lab change (copilot_bridge.lua). */
const HYPOTHETICAL_BLOCK = 'Lodestar hypothetical';

/** Custom modifier blocks of the active Configuration set: [{ title, enabled, lines }] (PoB2's "Custom Modifiers"). */
function parseCustomModifiers(xml) {
  const text = String(xml || '');
  const cfg = text.match(/<Config\b([^>]*)>([\s\S]*?)<\/Config>/);
  if (!cfg) return [];
  const active = attrsOf(cfg[1]).activeConfigSet || '1';
  let body = cfg[2];
  const sets = [...body.matchAll(/<ConfigSet\b([^>]*)>([\s\S]*?)<\/ConfigSet>/g)];
  if (sets.length) {
    const hit = sets.find((s) => attrsOf(s[1]).id === active) || sets[0];
    body = hit[2];
  }
  const out = [];
  for (const m of body.matchAll(/<CustomModifierBlock\b([^>]*)>([\s\S]*?)<\/CustomModifierBlock>/g)) {
    const a = attrsOf(m[1]);
    const lines = decodeXml(m[2]).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (lines.length) out.push({ title: a.title || 'Default', enabled: a.enabled !== 'false', lines });
  }
  return out;
}

/** Hypothetical modifier lines a saved build carries (the Lodestar block of its Custom Modifiers), [] when none. */
function hypotheticalLines(xml) {
  const block = parseCustomModifiers(xml).find((b) => b.title === HYPOTHETICAL_BLOCK && b.enabled);
  return block ? block.lines : [];
}

/**
 * Puts an item (PoB raw text) in a slot of the active item set and returns the new XML. Everything else in the file
 * stays byte-identical. Equipment slots only (jewel sockets live in the tree spec).
 */
function setSlotItem(xml, slotName, itemRaw) {
  const text = String(xml || '');
  const items = text.match(/<Items\b([^>]*)>([\s\S]*?)<\/Items>/);
  if (!items) throw new CopilotError(CODES.ENGINE_ERROR, 'Build XML has no <Items> section.');
  const itemsAttrs = attrsOf(items[1]);
  let body = items[2];
  const ids = [...body.matchAll(/<Item\b[^>]*\bid="(\d+)"/g)].map((m) => Number(m[1]));
  const newId = (ids.length ? Math.max(...ids) : 0) + 1;
  const itemXml = `\t\t<Item id="${newId}">\n${escapeXmlText(String(itemRaw).trim())}\n\t\t</Item>\n`;

  const sets = [...body.matchAll(/<ItemSet\b([^>]*)>([\s\S]*?)<\/ItemSet>/g)];
  if (!sets.length) throw new CopilotError(CODES.ENGINE_ERROR, 'Build XML has no <ItemSet>.');
  const activeId = itemsAttrs.activeItemSet || attrsOf(sets[0][1]).id;
  const set = sets.find((s) => attrsOf(s[1]).id === activeId) || sets[0];
  const slotRe = new RegExp(`<Slot\\b([^>]*\\bname="${slotName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"[^>]*?)\\/?>`);
  let setBody = set[2];
  if (slotRe.test(setBody)) {
    setBody = setBody.replace(slotRe, (_m, attrs) => {
      const next = /\bitemId="/.test(attrs) ? attrs.replace(/\bitemId="[^"]*"/, `itemId="${newId}"`) : `${attrs} itemId="${newId}"`;
      return `<Slot${next.replace(/\s+$/, '')}/>`;
    });
  } else {
    setBody = `\n\t\t\t<Slot name="${escapeXmlAttr(slotName)}" itemId="${newId}"/>${setBody}`;
  }
  const newSet = set[0].replace(set[2], () => setBody);
  body = body.replace(set[0], () => newSet);
  // New item before the first ItemSet, like PoB writes them.
  const firstSet = body.search(/[ \t]*<ItemSet\b/);
  body = firstSet >= 0 ? body.slice(0, firstSet) + itemXml + body.slice(firstSet) : body + itemXml;
  const out = text.replace(items[0], () => `<Items${items[1]}>${body}</Items>`);
  return { xml: out, itemId: newId, itemSetId: activeId };
}

module.exports = {
  decodeXml,
  escapeXmlText,
  encodePobCode,
  decodePobCode,
  parsePlayerStats,
  parseBuildAttrs,
  parseConfigInputs,
  parseCustomModifiers,
  hypotheticalLines,
  HYPOTHETICAL_BLOCK,
  setSlotItem,
};
