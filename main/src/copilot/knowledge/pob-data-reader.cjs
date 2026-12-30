'use strict';
/**
 * Reads game data from the player's own Path of Building 2 folder (Data/, TreeData/, manifest.xml, changelog.txt).
 * Nothing of PoB2 ships with the app. The Lua files are parsed as DATA with the app's literal-only parser
 * (main/src/pob/lua-table.cjs); no Lua is ever run. Function values and calls inside the skill files are cut out first.
 * Pure Node.js (no Electron).
 */
const fs = require('node:fs');
const path = require('node:path');
const { parseLuaTable } = require('../../pob/lua-table.cjs');
const { validatePobPath } = require('../../pob/pob-discovery.cjs');
const { plain } = require('./text.cjs');
const { manifestVersion, parseChangelog } = require('./pob-release.cjs');
const { compareVersions } = require('../../pob/pob-versions.cjs');

const MAX_FILE_BYTES = 64 * 1024 * 1024;
const TREE_VERSION_RE = /^\d+_\d+$/;
const SKILL_FILES = ['act_str', 'act_dex', 'act_int', 'sup_str', 'sup_dex', 'sup_int', 'other', 'minion'];
const MOD_FILES = { ModItem: 'item', ModCorrupted: 'corrupted', ModJewel: 'jewel', ModFlask: 'flask', ModCharm: 'charm' };

function readText(file) {
  const st = fs.statSync(file);
  if (st.size > MAX_FILE_BYTES) throw new Error(`file too large: ${path.basename(file)}`);
  return fs.readFileSync(file, 'utf8').replace(/\r\n?/g, '\n');
}

/** Folder with Data/ and TreeData/ (the PoB2 program folder), or null. */
function programFolder(pobPath) {
  const root = String(pobPath || '').trim();
  if (!root) return null;
  try {
    const v = validatePobPath(root);
    return v.valid ? v.programPath : null;
  } catch {
    return null;
  }
}

/** Stat description tables every skill scope ends in (the per-skill ones change together with these). */
const STAT_DESCRIPTION_FILES = ['skill_stat_descriptions', 'active_skill_gem_stat_descriptions', 'gem_stat_descriptions', 'stat_descriptions'];

/** Files whose size and mtime make up the cache key: a PoB2 update changes them. */
function sourceFiles(program) {
  const files = ['manifest.xml', 'changelog.txt', path.join('Data', 'Gems.lua')];
  for (const f of STAT_DESCRIPTION_FILES) files.push(path.join('Data', 'StatDescriptions', `${f}.lua`));
  for (const f of SKILL_FILES) files.push(path.join('Data', 'Skills', `${f}.lua`));
  for (const f of [...Object.keys(MOD_FILES), 'ModRunes', 'CurrencyNames']) files.push(path.join('Data', `${f}.lua`));
  for (const dir of ['Bases', 'Uniques']) {
    try {
      for (const f of fs.readdirSync(path.join(program, 'Data', dir)).filter((n) => n.endsWith('.lua')).sort()) files.push(path.join('Data', dir, f));
    } catch {
      /* folder missing: nothing from it */
    }
  }
  const latest = treeVersions(program)[0];
  if (latest) files.push(path.join('TreeData', latest, treeFileName(program, latest)));
  return files;
}

function stamp(program) {
  return sourceFiles(program).map((f) => {
    try {
      const st = fs.statSync(path.join(program, f));
      return `${f.replaceAll('\\', '/')}:${st.size}:${Math.round(st.mtimeMs)}`;
    } catch {
      return `${f}:none`;
    }
  });
}

function treeFileName(program, version) {
  for (const name of ['tree.lua', 'tree.json']) if (fs.existsSync(path.join(program, 'TreeData', version, name))) return name;
  return '';
}

function treeVersions(program) {
  let names = [];
  try {
    names = fs.readdirSync(path.join(program, 'TreeData'));
  } catch {
    return [];
  }
  const key = (v) => v.split('_').map(Number);
  return names
    .filter((n) => TREE_VERSION_RE.test(n) && treeFileName(program, n))
    .sort((a, b) => {
      const [a1, a2] = key(a);
      const [b1, b2] = key(b);
      return b1 - a1 || b2 - a2;
    });
}

/**
 * PoB2 version (manifest.xml), its release date and the newest tree version (= game version the data targets).
 * The changelog is not the installed version: PoB2 downloads it before it applies an update. So the date is the one of
 * the changelog entry for the manifest's version (null when that version is not listed), and the changelog's top
 * entry only names the version when the manifest has none.
 */
function versionInfo(program) {
  let pobVersion = null;
  let releases = [];
  try {
    pobVersion = manifestVersion(readText(path.join(program, 'manifest.xml')));
  } catch {
    /* unknown */
  }
  try {
    releases = parseChangelog(readText(path.join(program, 'changelog.txt')), { keep: Infinity });
  } catch {
    /* unknown */
  }
  pobVersion ||= releases[0]?.version || null;
  const pobDate = (pobVersion && releases.find((r) => compareVersions(r.version, pobVersion) === 0)?.date) || null;
  const trees = treeVersions(program);
  return {
    pob_version: pobVersion,
    pob_release_date: pobDate,
    tree_versions: trees,
    tree_version: trees[0] || null,
    // The newest passive tree PoB2 ships is named after the game patch it targets (e.g. 1_0 = 1.0).
    game_version: trees[0] ? trees[0].replace('_', '.') : null,
  };
}

// --- Lua helpers ---

/** Removes `key = { ... }` blocks (brace matching, strings respected). */
function stripTableKey(s, key) {
  const re = new RegExp(`\\b${key} = \\{`, 'g');
  let out = '';
  let from = 0;
  let m;
  while ((m = re.exec(s))) {
    out += s.slice(from, m.index);
    let j = m.index + m[0].length;
    let depth = 1;
    let quote = null;
    while (j < s.length && depth > 0) {
      const c = s[j];
      if (quote) {
        if (c === '\\') j++;
        else if (c === quote) quote = null;
      } else if (c === '"' || c === "'") quote = c;
      else if (c === '{') depth++;
      else if (c === '}') depth--;
      j++;
    }
    if (s[j] === ',') j++;
    from = j;
    re.lastIndex = j;
  }
  return out + s.slice(from);
}

/** Removes `key = function(...) ... end,` values: the function ends at the first `end` with the key's own indentation. */
function stripFunctions(s) {
  const re = /\n(\t*)(\w+) = function\(/g;
  let out = '';
  let from = 0;
  let m;
  while ((m = re.exec(s))) {
    const endRe = new RegExp(`\\n${m[1]}end,?`, 'g');
    endRe.lastIndex = m.index + m[0].length;
    const e = endRe.exec(s);
    if (!e) break;
    out += s.slice(from, m.index);
    from = e.index + e[0].length;
    re.lastIndex = from;
  }
  return out + s.slice(from);
}

/** `<name>["<id>"] = { ... }` entries of a generated PoB2 data file, parsed one by one (a bad entry is skipped). */
function luaEntries(text, prefix, clean = (b) => b) {
  const out = [];
  for (const part of text.split(new RegExp(`\\n${prefix}\\["`)).slice(1)) {
    const id = part.slice(0, part.indexOf('"'));
    let body = part.slice(part.indexOf('{'));
    body = body.slice(0, body.lastIndexOf('\n}') + 2);
    try {
      out.push([id, parseLuaTable(`return ${clean(body)}`)]);
    } catch {
      /* one odd entry must not hide the rest */
    }
  }
  return out;
}

const listOf = (v) => (Array.isArray(v) ? v : v && typeof v === 'object' ? Object.values(v) : []);
const keysTrue = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.keys(v).filter((k) => v[k]) : listOf(v));

// --- readers ---

/** Data/Gems.lua: gem item -> granted skill, tags, attribute split, tier. */
function readGems(program) {
  const raw = parseLuaTable(readText(path.join(program, 'Data', 'Gems.lua')).replace(/^--.*$/gm, ''));
  const out = [];
  for (const [id, g] of Object.entries(raw)) {
    if (!g?.name) continue;
    out.push({
      id,
      name: g.name,
      baseTypeName: g.baseTypeName || g.name,
      grantedEffectId: g.grantedEffectId || '',
      secondaryEffectId: g.secondaryGrantedEffectId || '',
      tags: keysTrue(g.tags),
      gemType: g.gemType || '',
      tagString: g.tagString || '',
      family: g.gemFamily || '',
      weaponRequirements: g.weaponRequirements || '',
      req: { str: g.reqStr || 0, dex: g.reqDex || 0, int: g.reqInt || 0 },
      tier: g.Tier || 0,
      maxLevel: g.naturalMaxLevel || 0,
    });
  }
  return out;
}

function cleanSkill(body) {
  return stripFunctions(stripTableKey(stripTableKey(body, 'statMap'), 'baseMods'))
    .replace(/SkillType\.(\w+)/g, '"$1"')
    .replace(/ModFlag\.(\w+)/g, '"$1"')
    .replace(/KeywordFlag\.(\w+)/g, '"$1"');
}

function costOf(level) {
  if (!level?.cost || typeof level.cost !== 'object') return null;
  const c = {};
  for (const [k, v] of Object.entries(level.cost)) if (typeof v === 'number') c[k] = v;
  return Object.keys(c).length ? c : null;
}

/** Array part of a Lua table that may also have named keys ({ 6, 8, actorLevel = 1 }), in order. */
function seq(v) {
  if (Array.isArray(v)) return v;
  if (!v || typeof v !== 'object') return [];
  const out = [];
  for (let k = 1; v[k] !== undefined; k++) out.push(v[k]);
  return out;
}

/** `{ "stat_id", value }` pairs of constantStats / qualityStats. */
function statPairs(v) {
  return seq(v)
    .map((p) => seq(p))
    .filter((p) => typeof p[0] === 'string' && typeof p[1] === 'number')
    .map((p) => [p[0], p[1]]);
}

/**
 * statSets of a granted effect: the parts of a skill the gem shows apart ("Ice Nova", "Cold-Infused"), each with its
 * description scope, constant stats, stat ids and the per-level values of the first ids (the rest are flags).
 */
function statSetsOf(s) {
  return seq(s.statSets)
    .filter((x) => x && typeof x === 'object')
    .map((x) => {
      const levels = {};
      const raw = x.levels && typeof x.levels === 'object' ? x.levels : {};
      for (const [n, l] of Array.isArray(raw) ? raw.map((l, i) => [i + 1, l]) : Object.entries(raw)) {
        const vals = seq(l).filter((y) => typeof y === 'number');
        if (vals.length) levels[Number(n)] = vals;
      }
      return {
        label: typeof x.label === 'string' ? x.label : '',
        scope: typeof x.statDescriptionScope === 'string' ? x.statDescriptionScope : '',
        constantStats: statPairs(x.constantStats),
        stats: seq(x.stats).filter((y) => typeof y === 'string'),
        levels,
      };
    });
}

/** Data/Skills/*.lua: granted effects (active and support), keyed by id. Only what the copilot needs. */
function readSkills(program) {
  const out = {};
  for (const f of SKILL_FILES) {
    let text;
    try {
      text = readText(path.join(program, 'Data', 'Skills', `${f}.lua`));
    } catch {
      continue;
    }
    for (const [id, s] of luaEntries(text, 'skills', cleanSkill)) {
      const levels = s.levels && typeof s.levels === 'object' ? s.levels : {};
      const levelList = Array.isArray(levels) ? levels.map((l, i) => [i + 1, l]) : Object.entries(levels).map(([k, l]) => [Number(k), l]);
      const lv = {};
      for (const [n, l] of levelList) {
        if (!l) continue;
        lv[n] = { req: l.levelRequirement ?? null, cost: costOf(l), mult: l.baseMultiplier ?? null, crit: l.critChance ?? null };
      }
      out[id] = {
        id,
        file: f,
        name: s.name || '',
        description: s.description || '',
        support: !!s.support,
        color: s.color || 0,
        hidden: !!s.hidden,
        skillTypes: keysTrue(s.skillTypes),
        minionSkillTypes: keysTrue(s.minionSkillTypes),
        requireSkillTypes: listOf(s.requireSkillTypes).map(String),
        addSkillTypes: listOf(s.addSkillTypes).map(String),
        excludeSkillTypes: listOf(s.excludeSkillTypes).map(String),
        ignoreMinionTypes: !!s.ignoreMinionTypes,
        castTime: typeof s.castTime === 'number' ? s.castTime : null,
        levels: lv,
        statSets: statSetsOf(s),
        qualityStats: statPairs(s.qualityStats),
      };
    }
  }
  return out;
}

/** Data/Bases/*.lua: item bases. */
function readBases(program) {
  const out = [];
  const dir = path.join(program, 'Data', 'Bases');
  let files = [];
  try {
    files = fs.readdirSync(dir).filter((n) => n.endsWith('.lua'));
  } catch {
    return out;
  }
  for (const f of files.sort()) {
    for (const [id, b] of luaEntries(readText(path.join(dir, f)), 'itemBases')) {
      if (!b?.name) continue;
      const tags = keysTrue(b.tags);
      out.push({
        id,
        name: b.name,
        type: b.type || '',
        subType: b.subType || '',
        file: f.replace(/\.lua$/, ''),
        implicit: b.implicit ? plain(b.implicit) : '',
        tags,
        req: b.req && typeof b.req === 'object' ? b.req : {},
        armour: b.armour || null,
        weapon: b.weapon || null,
        flask: b.flask || null,
        charm: b.charm || null,
        hidden: tags.includes('not_for_sale') || /Demigods|Royale/i.test(id),
      });
    }
  }
  return out;
}

/** Data/Uniques/*.lua: text blocks `[[ Name\nBase\nheaders...\nmods ]]`; the newest variant's lines only. */
function parseUniqueBlock(block, file) {
  const lines = block
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) return null;
  const name = lines[0];
  const base = lines[1];
  const meta = {};
  const variants = [];
  const mods = [];
  let implicits = 0;
  let i = 2;
  for (; i < lines.length; i++) {
    const l = lines[i];
    const h = /^(League|Requires Level|LevelReq|Source|Grants Skill|Limited to|Radius|Sockets|Version|Variant|Selected Variant|Implicits|Has Alt Variant[\w ]*|Selected Alt Variant[\w ]*|Crafted|Allow Duplicate Variants|Left ring slot|Right ring slot)(?::\s*|\s+)(.*)$/.exec(l);
    if (!h) break;
    if (h[1] === 'Variant') variants.push(h[2]);
    else if (h[1] === 'Implicits') implicits = Number(h[2]) || 0;
    else if (h[1] === 'Requires Level' || h[1] === 'LevelReq') meta.level = Number(h[2]) || null;
    else if (['League', 'Source', 'Grants Skill', 'Limited to', 'Radius'].includes(h[1])) meta[h[1].toLowerCase().replace(/ /g, '_')] = h[2];
  }
  const current = variants.length;
  const implicitLines = [];
  // "Implicits: N" counts the raw lines (every variant's); the filter by variant comes after.
  for (let n = 0; i < lines.length; i++, n++) {
    const raw = lines[i];
    const v = /\{variant:([\d,]+)\}/.exec(raw);
    if (v && current && !v[1].split(',').map(Number).includes(current)) continue;
    const l = plain(raw).trim();
    if (!l) continue;
    if (n < implicits) implicitLines.push(l);
    else mods.push(l);
  }
  return {
    name,
    base,
    file,
    implicits: implicitLines,
    explicits: mods,
    variant: current ? variants[current - 1] : null,
    ...meta,
  };
}

function readUniques(program) {
  const out = [];
  const dir = path.join(program, 'Data', 'Uniques');
  let files = [];
  try {
    files = fs.readdirSync(dir).filter((n) => n.endsWith('.lua'));
  } catch {
    return out;
  }
  for (const f of files.sort()) {
    const text = readText(path.join(dir, f));
    for (const m of text.matchAll(/\[\[\n?([\s\S]*?)\]\]/g)) {
      const u = parseUniqueBlock(m[1], f.replace(/\.lua$/, ''));
      if (u) out.push(u);
    }
  }
  return out;
}

/** Data/Mod*.lua: affixes with their text, tier level and the item tags that can roll them. */
function readMods(program) {
  const out = [];
  for (const [file, source] of Object.entries(MOD_FILES)) {
    let raw;
    try {
      raw = parseLuaTable(readText(path.join(program, 'Data', `${file}.lua`)).replace(/^--.*$/gm, ''));
    } catch {
      continue;
    }
    for (const [id, m] of Object.entries(raw)) {
      if (!m || typeof m !== 'object') continue;
      const lines = [];
      for (let k = 1; m[k] !== undefined || m[String(k)] !== undefined; k++) lines.push(String(m[k] ?? m[String(k)]));
      if (!lines.length) continue;
      const keys = listOf(m.weightKey).map(String);
      const vals = listOf(m.weightVal).map(Number);
      const rollsOn = keys.filter((k, n) => vals[n] > 0 && k !== 'default');
      out.push({
        id,
        source,
        type: m.type || '',
        affix: m.affix || '',
        text: lines.map((l) => plain(l)).join('\n'),
        level: m.level ?? null,
        group: m.group || '',
        tags: listOf(m.modTags).map(String),
        rollsOn,
      });
    }
  }
  return out;
}

/** Data/ModRunes.lua: runes, soul cores, idols and other socketables, with the effect per slot. */
function readSocketables(program) {
  let raw;
  try {
    raw = parseLuaTable(readText(path.join(program, 'Data', 'ModRunes.lua')).replace(/^--.*$/gm, ''));
  } catch {
    return [];
  }
  const out = [];
  for (const [name, slots] of Object.entries(raw)) {
    if (!slots || typeof slots !== 'object') continue;
    const effects = [];
    let type = '';
    let levelReq = null;
    for (const [slot, m] of Object.entries(slots)) {
      if (!m || typeof m !== 'object') continue;
      type ||= m.type || '';
      levelReq ??= m.levelReq ?? null;
      const lines = [];
      for (let k = 1; m[k] !== undefined || m[String(k)] !== undefined; k++) lines.push(plain(String(m[k] ?? m[String(k)])));
      if (lines.length) effects.push({ slot, text: lines.join('\n') });
    }
    if (effects.length) out.push({ name, type, levelReq, effects });
  }
  return out;
}

/** Data/CurrencyNames.lua: base item id -> English name of every currency-like item (the exchange uses these ids). */
function readCurrencyNames(program) {
  try {
    const raw = parseLuaTable(readText(path.join(program, 'Data', 'CurrencyNames.lua')).replace(/^--.*$/gm, ''));
    return Object.entries(raw)
      .filter(([, n]) => typeof n === 'string' && n)
      .map(([id, name]) => ({ id, name }));
  } catch {
    return [];
  }
}

/** Newest TreeData: every named node with its stats (and the anoint recipe when it has one). */
function readTree(program) {
  const version = treeVersions(program)[0];
  if (!version) return { version: null, nodes: [], classes: [] };
  const name = treeFileName(program, version);
  const text = readText(path.join(program, 'TreeData', version, name));
  const tree = name.endsWith('.lua') ? parseLuaTable(text) : JSON.parse(text);
  const nodes = [];
  for (const n of Object.values(tree.nodes || {})) {
    if (!n || !n.name || n.isOnlyImage || n.isProxy) continue;
    const id = Number(n.skill);
    if (!Number.isInteger(id)) continue;
    const kind = n.isKeystone ? 'keystone' : n.isNotable ? 'notable' : n.isJewelSocket ? 'jewel_socket' : n.isAscendancyStart ? 'ascendancy_start' : n.classesStart ? 'class_start' : n.isAttribute ? 'attribute' : 'small';
    nodes.push({
      id,
      name: n.name,
      kind,
      ascendancy: n.ascendancyName || null,
      stats: listOf(n.stats).map((s) => plain(s)),
      recipe: Array.isArray(n.recipe) && n.recipe.length ? n.recipe.map(String) : null,
      flavour: n.flavourText ? plain(n.flavourText) : null,
      connections: listOf(n.connections).length,
    });
  }
  const classes = listOf(tree.classes).map((c) => ({ name: c.name, ascendancies: listOf(c.ascendancies).map((a) => a.name || a.id) }));
  return { version, nodes, classes };
}

module.exports = {
  programFolder,
  sourceFiles,
  stamp,
  treeVersions,
  versionInfo,
  readGems,
  readSkills,
  readBases,
  readUniques,
  readMods,
  readSocketables,
  readCurrencyNames,
  readTree,
  parseUniqueBlock,
  stripTableKey,
  stripFunctions,
};
