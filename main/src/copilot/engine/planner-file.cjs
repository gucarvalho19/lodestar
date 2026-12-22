'use strict';
/**
 * Reader of the game's Build Planner files (.build): JSON with one "Build" object, documented by GGG at
 * https://www.pathofexile.com/developer/docs/game (docs/decisoes.md D39). This module only reads the text and cuts it
 * to size; what each id means is resolved by PoB2 (copilot_bridge.lua import_build_planner). No game data here.
 *
 * What the format carries: name, author, link, description, ascendancy (a game table id such as "Mercenary1"),
 * passives (a string id or { id, weapon_set, level_interval, additional_text }), skills ({ id, level_interval,
 * additional_text, support_skills }) and inventory_slots (hints: { inventory_id, slot_x, slot_y, level_interval,
 * unique_name, additional_text }). It has no character level, no gem level or quality (PoB2's exporter writes
 * "Level N, Q% Quality" as the hint text of a gem) and no attribute of an attribute passive.
 *
 * Pure Node.js (no Electron).
 */
const { CopilotError, CODES } = require('../errors.cjs');

const FORMAT = 'poe2-build-planner';
const MAX_FILE_BYTES = 1024 * 1024;
const MAX_FILES = 40;
const MAX_PASSIVES = 2000;
const MAX_SKILLS = 60;
const MAX_SUPPORTS = 12;
const MAX_ITEMS = 80;
const MAX_ITEM_LINES = 40;
const MAX_LINE_CHARS = 300;
const MAX_ID_CHARS = 200;

const refuse = (reason, message, details = {}) => new CopilotError(CODES.IMPORT_FAILED, message, { reason, ...details });

/** One line of display text: no control characters, single spaces, cut to `max`. */
function clean(value, max) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

/** A game id (passive, gem, inventory slot): printable ASCII with no spaces around; '' when it is not one. */
function gameId(value) {
  if (typeof value !== 'string') return '';
  const id = value.trim();
  return id && id.length <= MAX_ID_CHARS && /^[\x21-\x7e]+(?: [\x21-\x7e]+)*$/.test(id) ? id : '';
}

/** [min, max] of character levels, or null. */
function interval(value) {
  if (!Array.isArray(value) || value.length !== 2) return null;
  const lo = Number(value[0]);
  const hi = Number(value[1]);
  if (!Number.isInteger(lo) || !Number.isInteger(hi) || lo < 0 || hi > 100 || lo > hi) return null;
  return [lo, hi];
}

/**
 * The hint text without the game's markup (<bold>{text}, <rgb(1, 2, 3)>{text}, nested) and split into lines; a line
 * numbered by the exporter ("3. +21% to Cold Resistance") loses the number.
 */
function textLines(value) {
  if (typeof value !== 'string') return [];
  const plain = value
    .replace(/<[^<>{}\n]{1,40}>\s*\{/g, '')
    .replace(/[{}]/g, '')
    .replace(/\r\n?/g, '\n');
  const out = [];
  for (const raw of plain.split('\n')) {
    const line = clean(raw, MAX_LINE_CHARS).replace(/^\d{1,2}[.)]\s+/, '');
    if (line) out.push(line);
    if (out.length >= MAX_ITEM_LINES) break;
  }
  return out;
}

/** Gem level and quality from the hint PoB2's exporter writes ("Level 14", "Level 20, 12% Quality"); {} otherwise. */
function gemHint(value) {
  const lines = textLines(value);
  if (lines.length !== 1) return {};
  const m = /^Level (\d{1,2})(?:, (\d{1,2})% Quality)?$/i.exec(lines[0]);
  if (!m) return {};
  const level = Number(m[1]);
  if (level < 1 || level > 40) return {};
  return { level, ...(m[2] ? { quality: Math.min(Number(m[2]), 40) } : {}) };
}

/**
 * A character level written in a stage name: "Level 90 - ...", "Lv. 85", "nível 70", or a name that starts with the
 * number ("56 - ...", "70 third trial"). A version such as "1.0 Thunder" is not a level. null when there is none.
 */
function levelFromName(name) {
  const text = clean(String(name || ''), 300);
  const said = /(?:^|[^a-z])(?:level|lvl|lv|n[ií]vel)\.?\s*(\d{1,3})(?![\d.,]\d)/i.exec(text) || /^(\d{1,3})(?![\d.,])(?=\s|$|-)/.exec(text);
  if (!said) return null;
  const n = Number(said[1]);
  return n >= 2 && n <= 100 ? n : null;
}

/** True when the text can only be a Build Planner file: a JSON object (a PoB2 code never starts with a brace). */
function looksLikePlannerText(text) {
  return typeof text === 'string' && /^\uFEFF?\s*\{/.test(text);
}

function gemEntry(raw) {
  const obj = typeof raw === 'string' ? { id: raw } : raw && typeof raw === 'object' ? raw : null;
  const id = gameId(obj?.id);
  if (!id) return null;
  return { id, ...gemHint(obj.additional_text), ...(interval(obj.level_interval) ? { level_interval: interval(obj.level_interval) } : {}) };
}

/**
 * One .build file as the engine takes it.
 * @param {string} text the file's content
 * @param {{ fileName?: string }} [o]
 * @returns {{ format, name, file_name, author, link, description, ascendancy, name_level, file, counts, skipped }}
 *   file = what goes to PoB2 (ascendancy, passives, skills, items); counts = what the file lists; skipped = entries of
 *   the file that are not readable (no id) or past a limit, by kind.
 */
function parsePlannerFile(text, { fileName = '' } = {}) {
  const source = String(text ?? '').replace(/^\uFEFF/, '');
  const file_name = clean(String(fileName || '').replace(/^.*[\\/]/, ''), 160);
  const bytes = Buffer.byteLength(source, 'utf8');
  if (bytes > MAX_FILE_BYTES) throw refuse('planner-too-big', 'The Build Planner file is too big.', { file: file_name, bytes, max_bytes: MAX_FILE_BYTES });
  let json;
  try {
    json = JSON.parse(source);
  } catch {
    throw refuse('planner-invalid-json', 'The file is not valid JSON, so it is not a Build Planner (.build) file.', { file: file_name });
  }
  if (!json || typeof json !== 'object' || Array.isArray(json)) throw refuse('planner-not-a-build', 'The JSON is not a Build Planner (.build) file: it has no build object.', { file: file_name });
  const lists = ['passives', 'skills', 'inventory_slots'].filter((k) => Array.isArray(json[k]));
  if (!lists.length) throw refuse('planner-not-a-build', 'The JSON is not a Build Planner (.build) file: it lists no passives, skills or inventory slots.', { file: file_name });
  const skipped = { passives: 0, skills: 0, supports: 0, items: 0 };

  const passives = [];
  const listedPassives = Array.isArray(json.passives) ? json.passives : [];
  for (const raw of listedPassives.slice(0, MAX_PASSIVES)) {
    const obj = typeof raw === 'string' ? { id: raw } : raw && typeof raw === 'object' ? raw : null;
    const id = gameId(obj?.id);
    if (!id) {
      skipped.passives++;
      continue;
    }
    const set = Number(obj.weapon_set);
    passives.push({ id, ...(Number.isInteger(set) && set >= 1 && set <= 3 ? { weapon_set: set } : {}), ...(interval(obj.level_interval) ? { level_interval: interval(obj.level_interval) } : {}) });
  }
  skipped.passives += Math.max(0, listedPassives.length - MAX_PASSIVES);
  // The same passive listed twice for the same weapon set says nothing new (one exporter repeats every attribute node).
  const seen = new Set();
  const unique = [];
  for (const p of passives) {
    const key = `${p.id}|${p.weapon_set || 0}|${p.level_interval ? p.level_interval.join('-') : ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(p);
  }

  const skills = [];
  const listedSkills = Array.isArray(json.skills) ? json.skills : [];
  let supportsListed = 0;
  for (const raw of listedSkills.slice(0, MAX_SKILLS)) {
    const supportsRaw = raw && typeof raw === 'object' && Array.isArray(raw.support_skills) ? raw.support_skills : [];
    supportsListed += supportsRaw.length;
    const gem = gemEntry(raw);
    if (!gem) {
      skipped.skills++;
      skipped.supports += supportsRaw.length;
      continue;
    }
    const supports = [];
    for (const s of supportsRaw.slice(0, MAX_SUPPORTS)) {
      const sup = gemEntry(s);
      if (sup) supports.push(sup);
      else skipped.supports++;
    }
    skipped.supports += Math.max(0, supportsRaw.length - MAX_SUPPORTS);
    skills.push({ ...gem, supports });
  }
  skipped.skills += Math.max(0, listedSkills.length - MAX_SKILLS);

  const items = [];
  const listedItems = Array.isArray(json.inventory_slots) ? json.inventory_slots : [];
  for (const raw of listedItems.slice(0, MAX_ITEMS)) {
    const inventory_id = gameId(raw?.inventory_id);
    const lines = textLines(raw?.additional_text);
    const unique_name = clean(raw?.unique_name, 120);
    if (!inventory_id || (!lines.length && !unique_name)) {
      skipped.items++;
      continue;
    }
    const x = Number(raw.slot_x);
    const y = Number(raw.slot_y);
    items.push({
      inventory_id,
      slot_x: Number.isInteger(x) && x >= 0 && x < 20 ? x : 0,
      slot_y: Number.isInteger(y) && y >= 0 && y < 20 ? y : 0,
      ...(interval(raw.level_interval) ? { level_interval: interval(raw.level_interval) } : {}),
      ...(unique_name ? { unique_name } : {}),
      lines,
    });
  }
  skipped.items += Math.max(0, listedItems.length - MAX_ITEMS);

  const name = clean(json.name, 160);
  const link = clean(json.link, 500);
  return {
    format: FORMAT,
    name: name || file_name.replace(/\.build$/i, '') || '',
    file_name,
    author: clean(json.author, 120),
    // Shown as the origin of the build, never requested.
    link: /^https?:\/\/[^\s]+$/i.test(link) ? link : '',
    description: textLines(json.description).join('\n').slice(0, 2000),
    ascendancy: gameId(json.ascendancy),
    // The file's name is only read when the build has no name of its own (a name such as "5/6" loses its slash there).
    name_level: levelFromName(name || file_name.replace(/\.build$/i, '')),
    file: { ascendancy: gameId(json.ascendancy), passives: unique, skills, items },
    counts: {
      passives_listed: listedPassives.length,
      passives_repeated: passives.length - unique.length,
      skills_listed: listedSkills.length,
      supports_listed: supportsListed,
      items_listed: listedItems.length,
    },
    skipped,
  };
}

/**
 * The part the names of a set of stages share at the end ("Act 1 - Thunder Test", "Level 90 - Thunder Test" ->
 * "Thunder Test"), cut at a word boundary; '' when they share none of at least 4 characters.
 */
function commonName(names) {
  const list = [...new Set(names.map((n) => clean(String(n || ''), 160)))].filter(Boolean);
  if (list.length < 2) return '';
  const first = list[0];
  let n = 0;
  while (n < first.length && list.every((s) => n < s.length && s[s.length - 1 - n] === first[first.length - 1 - n])) n++;
  let suffix = first.slice(first.length - n);
  // Only whole words: a shared part that starts in the middle of a word loses that word.
  if (/^\S/.test(suffix) && list.some((s) => s.length > n && /\S/.test(s[s.length - n - 1]))) {
    const space = suffix.search(/\s/);
    suffix = space < 0 ? '' : suffix.slice(space);
  }
  suffix = suffix.replace(/^[\s\-–—:|·]+/, '').trim();
  return suffix.length >= 4 ? suffix : '';
}

/** A stage's own label: its name without the part every stage shares. */
function stageLabel(name, shared) {
  const text = String(name || '');
  if (!shared || !text.endsWith(shared) || text.length === shared.length) return text;
  const label = text.slice(0, text.length - shared.length).replace(/[\s\-–—:|·]+$/, '').trim();
  return label || text;
}

module.exports = { FORMAT, MAX_FILE_BYTES, MAX_FILES, parsePlannerFile, looksLikePlannerText, levelFromName, textLines, commonName, stageLabel };
