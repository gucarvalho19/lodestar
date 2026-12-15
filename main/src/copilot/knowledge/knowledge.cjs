'use strict';
/**
 * Game knowledge for the copilot: one in-memory index of skill gems, support gems, passives, item bases, uniques, mods and
 * the app's own guides, with search by exact name, by id and by terms (English and, when the app has it, Portuguese).
 *
 * Sources, in order of preference (docs/copiloto/dados.md):
 *  1. The player's Path of Building 2 folder (Data/, TreeData/): the same data the calculation engine uses, of the PoB2
 *     version the player has. Nothing of PoB2 ships with the app.
 *  2. Data already in the app: Portuguese names (renderer/public/data/*-pt.json) and guides (content/guides).
 *
 * The index is cached on disk (<dataDir>/copilot/knowledge/index.json) and rebuilt when the PoB2 files, the app version
 * or the index format change. All text is game/guide DATA: it is searched and returned, never interpreted.
 * Pure Node.js (no Electron).
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const reader = require('./pob-data-reader.cjs');
const { createStatDescriber } = require('./stat-text.cjs');
const { readJson, writeJsonAtomic } = require('./json-store.cjs');
const { norm, tokens, clip } = require('./text.cjs');
const { CopilotError } = require('../errors.cjs');

/** Bump when the index layout changes: the disk cache is then rebuilt. */
const INDEX_FORMAT = 3;
const REPO = path.resolve(__dirname, '..', '..', '..', '..');
const KINDS = ['skill_gem', 'support_gem', 'passive', 'item_base', 'unique', 'mod', 'socketable', 'currency', 'guide'];
const MAX_LIMIT = 50;

function appVersion() {
  try {
    return require('../../../../package.json').version || '0';
  } catch {
    return '0';
  }
}

/** Folders that may hold the app's Portuguese name tables: dev tree first, then the packaged Angular output. */
function defaultNamesDirs() {
  return [path.join(REPO, 'renderer', 'public', 'data'), path.join(REPO, 'dist', 'lodestar', 'browser', 'data')];
}

function firstExisting(dirs, file) {
  for (const d of dirs) {
    const f = path.join(d, file);
    if (fs.existsSync(f)) return f;
  }
  return null;
}

/**
 * Size and time of one of the app's own files, for the cache key. For a file packed in the app's .asar only the size:
 * Electron makes up the times of those files (the moment its asar layer started), so they differ between the main
 * process and a worker thread and change every time the app opens. The app version is in the key as well.
 */
function statKey(file) {
  try {
    const st = fs.statSync(file);
    if (/\.asar([\\/]|$)/i.test(file)) return `${st.size}`;
    return `${st.size}:${Math.round(st.mtimeMs)}`;
  } catch {
    return 'none';
  }
}

// --- support compatibility (same rule as PoB2's calcLib.canGrantedEffectSupportActiveSkill, reimplemented) ---

/** Type expression in postfix form: plain types push "has it?"; AND/OR combine the top two; NOT flips the top. */
function typeExpressionMatches(expr, types, minionTypes) {
  const stack = [];
  for (const t of expr) {
    if (t === 'OR') {
      const b = stack.pop();
      stack.push(stack.pop() || b);
    } else if (t === 'AND') {
      const b = stack.pop();
      stack.push(stack.pop() && b);
    } else if (t === 'NOT') {
      stack.push(!stack.pop());
    } else {
      stack.push(types.has(t) || (minionTypes ? minionTypes.has(t) : false));
    }
  }
  return stack.some(Boolean);
}

function canSupport(support, active) {
  if (!support || !active) return false;
  const types = new Set(active.skillTypes);
  const minion = support.ignoreMinionTypes ? null : new Set(active.minionSkillTypes);
  if (support.excludeSkillTypes.length && typeExpressionMatches(support.excludeSkillTypes, types, null)) return false;
  return !support.requireSkillTypes.length || typeExpressionMatches(support.requireSkillTypes, types, minion);
}

/** In-game attribute requirement of a gem (PoB2's calcLib.getGemStatRequirement): 0 below 8. */
function gemStatRequirement(levelRequirement, multi) {
  if (!multi) return 0;
  const req = Math.floor((5 + (levelRequirement - 3) * 1.7) * (multi / 100) ** 0.9 + 0.5) + 4;
  return req < 8 ? 0 : req;
}

// --- gem stat lines (what the gem shows under its description) ---

/**
 * The stat lines of each part of a skill ("Ice Nova", "Cold-Infused"), as the game writes them: `stats` are the lines
 * that do not change with the gem level, `by_level` the ones that do, at the first and at the gem's natural max level.
 * Flags (stat ids past the per-level values) count as 1, as in PoB2.
 */
function gemStatSets(describer, skill, maxLevel) {
  const out = [];
  for (const set of skill.statSets || []) {
    if (!set.scope) continue;
    const levelKeys = Object.keys(set.levels).map(Number).sort((a, b) => a - b);
    const lo = levelKeys[0];
    const hi = levelKeys.includes(maxLevel) ? maxLevel : levelKeys[levelKeys.length - 1];
    const at = (n) => {
      const vals = set.levels[n] || [];
      return describer.describe(set.scope, [...set.constantStats, ...set.stats.map((id, i) => [id, vals[i] ?? 1])]);
    };
    const first = at(lo);
    const last = hi !== lo ? at(hi) : first;
    const fixed = first.filter((l) => last.includes(l));
    const entry = { label: set.label, stats: fixed };
    const varying = (lines) => lines.filter((l) => !fixed.includes(l));
    if (varying(first).length || varying(last).length) entry.by_level = { [lo]: varying(first), ...(hi !== lo ? { [hi]: varying(last) } : {}) };
    if (entry.stats.length || entry.by_level) out.push(entry);
  }
  return out;
}

/** Quality lines at 20% quality (the table gives the value per 1%). */
function gemQualityLines(describer, skill) {
  const scope = skill.statSets?.[0]?.scope;
  if (!scope || !skill.qualityStats?.length) return [];
  return describer.describe(scope, skill.qualityStats.map(([id, v]) => [id, Math.trunc(v * 20 + (v < 0 ? -1e-9 : 1e-9))]), { quality: true });
}

// --- guides (content/guides/<id>/{pt,en}.json) ---

function blockText(v, out) {
  if (typeof v === 'string') {
    if (!/^(https?:|\/|[\w-]+\.(webp|png|jpg))/.test(v)) out.push(v);
  } else if (Array.isArray(v)) v.forEach((x) => blockText(x, out));
  else if (v && typeof v === 'object') {
    for (const [k, x] of Object.entries(v)) if (!['t', 'cls', 'icon', 'src', 'url', 'thumb', 'route', 'image'].includes(k)) blockText(x, out);
  }
}

function readGuides(contentDir) {
  const out = [];
  const dir = contentDir ? path.join(contentDir, 'guides') : null;
  if (!dir || !fs.existsSync(dir)) return out;
  for (const id of fs.readdirSync(dir).sort()) {
    for (const lang of ['pt', 'en']) {
      const g = readJson(path.join(dir, id, `${lang}.json`));
      if (!g || !Array.isArray(g.chapters)) continue;
      for (const ch of g.chapters) {
        const parts = [];
        if (ch.intro) parts.push(ch.intro);
        blockText(ch.blocks || [], parts);
        out.push({
          guide: id,
          chapter: ch.id || '',
          lang: lang === 'pt' ? 'pt-BR' : 'en',
          title: `${g.title || id}: ${ch.title || ch.id || ''}`,
          text: parts.join('\n').replace(/\*\*/g, ''),
          category: g.category || '',
        });
      }
    }
  }
  return out;
}

function guideStamp(contentDir) {
  const dir = contentDir ? path.join(contentDir, 'guides') : null;
  if (!dir || !fs.existsSync(dir)) return ['guides:none'];
  const out = [];
  for (const id of fs.readdirSync(dir).sort()) for (const lang of ['pt', 'en']) out.push(`${id}/${lang}:${statKey(path.join(dir, id, `${lang}.json`))}`);
  return out;
}

// --- index build ---

function buildIndex({ program, contentDir, names, log }) {
  const entries = [];
  const info = program ? reader.versionInfo(program) : {};
  const pobSrc = (file) => `Path of Building 2 ${info.pob_version || ''} (${file})`.replace('  ', ' ');
  const ptGem = names.gems || {};
  const ptBase = names.bases || {};
  const ptUnique = names.uniques || {};
  const ptItem = names.items || {};
  const counts = {};
  const add = (e) => {
    entries.push(e);
    counts[e.k] = (counts[e.k] || 0) + 1;
  };

  if (program) {
    const skills = reader.readSkills(program);
    const gems = reader.readGems(program);
    const describer = createStatDescriber(program);
    // Active skills that come from gems (to list compatible supports), kept slim.
    const actives = {};
    for (const g of gems) {
      const s = skills[g.grantedEffectId];
      if (!s) continue;
      const support = g.tags.includes('support') || s.support;
      const kind = support ? 'support_gem' : 'skill_gem';
      const lv = s.levels || {};
      const levelKeys = Object.keys(lv).map(Number).sort((a, b) => a - b);
      const levels = {};
      for (const n of levelKeys) levels[n] = lv[n];
      let statSets = [];
      let quality = [];
      try {
        statSets = gemStatSets(describer, s, g.maxLevel || 20);
        quality = gemQualityLines(describer, s);
      } catch (err) {
        log('conhecimento: linhas de stat indisponíveis', { gem: g.name, msg: err.message });
      }
      add({
        k: kind,
        id: g.id,
        n: g.name,
        pt: ptGem[g.name] || null,
        t: s.description || '',
        // Searched along with the description: the level-independent stat lines, by part of the skill.
        x: statSets.map((x) => [x.label, ...x.stats].join('. ')).join('\n'),
        src: pobSrc(`Data/Gems.lua, Data/Skills/${s.file}.lua, Data/StatDescriptions`),
        d: {
          skill_id: s.id,
          gem_type: g.gemType,
          tags: g.tags.filter((t) => !['strength', 'dexterity', 'intelligence', 'grants_active_skill'].includes(t)),
          tag_string: g.tagString,
          family: g.family || null,
          weapon_requirements: g.weaponRequirements || null,
          attribute_split: g.req,
          tier: g.tier,
          max_level: g.maxLevel,
          cast_time: s.castTime,
          skill_types: s.skillTypes,
          minion_skill_types: s.minionSkillTypes,
          require_skill_types: s.requireSkillTypes,
          exclude_skill_types: s.excludeSkillTypes,
          add_skill_types: s.addSkillTypes,
          ignore_minion_types: s.ignoreMinionTypes,
          levels,
          stat_sets: statSets,
          quality,
        },
      });
      if (!support) actives[g.id] = true;
    }
    for (const b of reader.readBases(program)) {
      if (b.hidden) continue;
      add({
        k: 'item_base',
        id: b.id,
        n: b.name,
        pt: ptBase[b.name] || null,
        t: b.implicit,
        src: pobSrc(`Data/Bases/${b.file}.lua`),
        d: { type: b.type, sub_type: b.subType || null, implicit: b.implicit || null, req: b.req, armour: b.armour, weapon: b.weapon, flask: b.flask, charm: b.charm, tags: b.tags },
      });
    }
    for (const u of reader.readUniques(program)) {
      add({
        k: 'unique',
        id: `unique:${u.name}`,
        n: u.name,
        pt: ptUnique[u.name] || null,
        t: [...u.implicits, ...u.explicits].join('\n'),
        src: pobSrc(`Data/Uniques/${u.file}.lua`),
        d: { base: u.base, base_pt: ptBase[u.base] || null, slot_file: u.file, level: u.level ?? null, implicits: u.implicits, explicits: u.explicits, variant: u.variant, league: u.league || null, source: u.source || null, grants_skill: u.grants_skill || null, limited_to: u.limited_to || null },
      });
    }
    for (const m of reader.readMods(program)) {
      add({
        k: 'mod',
        id: m.id,
        n: m.affix || m.id,
        pt: null,
        t: m.text,
        src: pobSrc(`Data/Mod${m.source === 'item' ? 'Item' : m.source[0].toUpperCase() + m.source.slice(1)}.lua`),
        d: { source: m.source, type: m.type, affix: m.affix || null, text: m.text, level: m.level, group: m.group, tags: m.tags, rolls_on: m.rollsOn },
      });
    }
    for (const r of reader.readSocketables(program)) {
      add({
        k: 'socketable',
        id: `socketable:${r.name}`,
        n: r.name,
        pt: ptItem[r.name] || null,
        t: r.effects.map((x) => `${x.slot}: ${x.text}`).join('\n'),
        src: pobSrc('Data/ModRunes.lua'),
        d: { type: r.type, level_requirement: r.levelReq, effects: r.effects },
      });
    }
    const seenCurrency = new Set();
    for (const c of reader.readCurrencyNames(program)) {
      if (seenCurrency.has(c.name)) continue;
      seenCurrency.add(c.name);
      add({ k: 'currency', id: c.id, n: c.name, pt: ptItem[c.name] || null, t: '', src: pobSrc('Data/CurrencyNames.lua'), d: {} });
    }
    const tree = reader.readTree(program);
    // The first 1_0 tree came without anoint recipes: take them, by node id, from the newest tree that has them.
    let recipes = {};
    try {
      const r = require('../../pob/pob2-data.cjs').anointRecipes(program);
      if (r.ok) for (const x of r.data.recipes) recipes[x.id] = { recipe: x.recipe, tree: r.data.version };
    } catch (err) {
      log('conhecimento: receitas de unção indisponíveis', { msg: err.message });
      recipes = {};
    }
    for (const n of tree.nodes) {
      const rec = n.recipe ? { recipe: n.recipe, tree: tree.version } : recipes[n.id] || null;
      add({
        k: 'passive',
        id: `passive:${n.id}`,
        n: n.name,
        pt: null,
        t: n.stats.join('\n'),
        src: pobSrc(`TreeData/${tree.version}`),
        d: { node_id: n.id, type: n.kind, ascendancy: n.ascendancy, stats: n.stats, anoint_recipe: rec ? rec.recipe : null, anoint_recipe_tree: rec && rec.tree !== tree.version ? rec.tree : undefined, flavour: n.flavour, tree_version: tree.version },
      });
    }
    info.classes = tree.classes;
  }

  for (const g of readGuides(contentDir)) {
    add({
      k: 'guide',
      id: `guide:${g.guide}/${g.chapter}:${g.lang}`,
      n: g.title,
      pt: null,
      t: g.text,
      src: `Guia do app (content/guides/${g.guide}/${g.lang === 'pt-BR' ? 'pt' : 'en'}.json)`,
      d: { guide: g.guide, chapter: g.chapter, lang: g.lang, category: g.category },
    });
  }
  return { entries, info, counts };
}

/**
 * @param {object} o
 * @param {string|(() => string)} [o.pobPath] PoB2 folder (or a function that reads it from the settings when needed)
 * @param {string} [o.contentDir] the app's content/ folder (guides); default: the repository's, when it exists
 * @param {string} [o.dataDir] data folder (userData in the app); the cache goes to <dataDir>/copilot/knowledge
 * @param {string[]} [o.namesDirs] folders with names-pt.json and gem-names-pt.json
 * @param {(msg: string, data?: object) => void} [o.log]
 */
function createKnowledge({ pobPath, contentDir, dataDir, namesDirs, log = () => {}, now = () => Date.now() } = {}) {
  const content = contentDir === undefined ? (fs.existsSync(path.join(REPO, 'content', 'guides')) ? path.join(REPO, 'content') : null) : contentDir;
  const nameDirs = namesDirs || defaultNamesDirs();
  const cacheFile = dataDir ? path.join(dataDir, 'copilot', 'knowledge', 'index.json') : null;
  const resolvePob = () => (typeof pobPath === 'function' ? pobPath() : pobPath) || process.env.LODESTAR_POB_PATH || '';

  let state = null; // { key, entries, info, counts, built_at, ... , byId, byName }

  function names() {
    const out = {};
    const n = readJson(firstExisting(nameDirs, 'names-pt.json') || '');
    const g = readJson(firstExisting(nameDirs, 'gem-names-pt.json') || '');
    out.gems = g?.gems || {};
    out.bases = n?.bases || {};
    out.uniques = n?.uniques || {};
    out.items = n?.items || {};
    out.stamp = `${statKey(firstExisting(nameDirs, 'names-pt.json') || '')}|${statKey(firstExisting(nameDirs, 'gem-names-pt.json') || '')}`;
    return out;
  }

  function computeKey(program, namesStamp) {
    const parts = [`format:${INDEX_FORMAT}`, `app:${appVersion()}`, `pob:${program || 'none'}`, ...(program ? reader.stamp(program) : []), ...guideStamp(content), `names:${namesStamp}`];
    return crypto.createHash('sha1').update(parts.join('\n')).digest('hex');
  }

  function prepare(raw) {
    const byId = new Map();
    const byName = new Map();
    for (const e of raw.entries) {
      e._n = norm(e.n);
      e._pt = e.pt ? norm(e.pt) : '';
      e._t = norm(e.x ? `${e.t} ${e.x}` : e.t);
      byId.set(e.id, e);
      for (const key of [e._n, e._pt]) {
        if (!key) continue;
        const list = byName.get(key);
        if (list) list.push(e);
        else byName.set(key, [e]);
      }
    }
    return { ...raw, byId, byName };
  }

  /** What the index must be built from right now: PoB2 folder, Portuguese names and the key of both. */
  function current() {
    const program = reader.programFolder(resolvePob());
    const nm = names();
    return { program, nm, key: computeKey(program, nm.stamp) };
  }

  function loadCache(cur) {
    if (!cacheFile) return false;
    const cached = readJson(cacheFile);
    if (!cached || cached.key !== cur.key || !Array.isArray(cached.entries)) return false;
    state = prepare({ ...cached, program: cur.program, from_cache: true });
    log('conhecimento: índice do cache', { entries: cached.entries.length });
    return true;
  }

  /** Loads (cache) or builds the index; cheap when nothing changed (stats of the source files only). */
  function ensure() {
    const cur = current();
    if (state && state.key === cur.key) return state;
    if (loadCache(cur)) return state;
    const { program, nm, key } = cur;
    const t0 = now();
    const built = buildIndex({ program, contentDir: content, names: nm, log });
    const raw = { key, format: INDEX_FORMAT, app_version: appVersion(), built_at: new Date(now()).toISOString(), info: built.info, counts: built.counts, entries: built.entries };
    if (cacheFile) {
      try {
        writeJsonAtomic(cacheFile, raw);
      } catch (err) {
        log('conhecimento: cache não gravado', { msg: err.message });
      }
    }
    log('conhecimento: índice montado', { entries: built.entries.length, ms: now() - t0, pob: !!program });
    state = prepare({ ...raw, program, from_cache: false });
    return state;
  }

  // --- warm-up: the index built off the main thread ---

  let warming = null;
  let warmFailed = null; // { key, error }: the worker already failed for these same files

  /**
   * Gets the index ready without blocking the caller's thread: when it has to be built (first use, or the PoB2 files
   * changed), a worker thread (index-worker.cjs) builds it and writes the disk cache, and this thread only reads the
   * cache. Reads the player's PoB2 folder and the app's own files; no network. Resolves, never rejects:
   *   { status: 'ready', from: 'memory' | 'cache' | 'worker', entries, ms }
   *   { status: 'skipped', reason }  (no cache folder to hand the index over: ensure() builds it when first needed)
   *   { status: 'failed', error, repeated? }  (ensure() still builds it in this thread when first needed)
   * Calls made while one is running share it. A failure is remembered for the same files (same key): the next calls
   * answer { status: 'failed', repeated: true } at once, without another worker, until the files change.
   */
  function warm() {
    if (warming) return warming;
    const t0 = now();
    let cur;
    try {
      cur = current();
      if (state && state.key === cur.key) return Promise.resolve({ status: 'ready', from: 'memory', entries: state.entries.length, ms: now() - t0 });
      if (!cacheFile) return Promise.resolve({ status: 'skipped', reason: 'NO_CACHE_DIR' });
      if (loadCache(cur)) return Promise.resolve({ status: 'ready', from: 'cache', entries: state.entries.length, ms: now() - t0 });
      if (warmFailed?.key === cur.key) return Promise.resolve({ status: 'failed', error: warmFailed.error, repeated: true });
    } catch (err) {
      return Promise.resolve({ status: 'failed', error: String(err?.message || err) });
    }
    warming = new Promise((resolve) => {
      let settled = false;
      const done = (res) => {
        if (settled) return;
        settled = true;
        warming = null;
        warmFailed = res.status === 'failed' ? { key: cur.key, error: res.error } : null;
        if (res.status === 'failed') log('conhecimento: índice fora do turno falhou', { msg: res.error, ...(res.keys ? { keys: res.keys } : {}) });
        resolve(res);
      };
      try {
        const { Worker } = require('node:worker_threads');
        const worker = new Worker(path.join(__dirname, 'index-worker.cjs'), {
          workerData: { pobPath: resolvePob(), contentDir: content, dataDir, namesDirs: nameDirs },
        });
        worker.unref();
        worker.on('message', (m) => {
          if (m?.log) return log(String(m.log[0]), m.log[1]);
          if (!m?.done) return;
          try {
            // The files may have changed while the worker read them: then the cache is not the one wanted.
            const after = current();
            if (!loadCache(after)) {
              const short = (k) => String(k || '').slice(0, 8);
              return done({ status: 'failed', error: 'the index written by the worker does not match the files now', keys: { before: short(cur.key), worker: short(m.key), now: short(after.key) } });
            }
            done({ status: 'ready', from: 'worker', entries: state.entries.length, ms: now() - t0 });
          } catch (err) {
            done({ status: 'failed', error: String(err?.message || err) });
          }
        });
        worker.on('error', (err) => done({ status: 'failed', error: String(err?.message || err) }));
        worker.on('exit', (code) => done({ status: 'failed', error: `index worker exited (${code}) without an index` }));
      } catch (err) {
        done({ status: 'failed', error: String(err?.message || err) });
      }
    });
    return warming;
  }

  function requirePob(s) {
    if (!s.program) {
      throw new CopilotError('UNAVAILABLE', 'Path of Building 2 was not found: set its folder in the settings (game data comes from the player\'s PoB2).', {
        hint: 'LODESTAR_POB_PATH or the PoB2 folder setting',
      });
    }
  }

  function versions(s) {
    return { pob_version: s.info?.pob_version ?? null, game_version: s.info?.game_version ?? null };
  }

  // --- search ---

  function score(e, q, toks) {
    let s = 0;
    if (e._n === q || e._pt === q) s += 1000;
    else if (e._n.startsWith(q) || (e._pt && e._pt.startsWith(q))) s += 400;
    const nameHay = ` ${e._n} ${e._pt} `;
    const textHay = ` ${e._t} `;
    let matched = 0;
    for (const t of toks) {
      if (nameHay.includes(` ${t} `)) {
        s += 60;
        matched++;
      } else if (nameHay.includes(` ${t}`)) {
        s += 35;
        matched++;
      } else if (textHay.includes(` ${t} `)) {
        s += 14;
        matched++;
      } else if (t.length >= 4 && textHay.includes(` ${t}`)) {
        s += 8;
        matched++;
      }
    }
    if (!s) return 0;
    if (matched < toks.length) s = s * (matched / toks.length) * 0.5;
    // The words together, in order ("cold infusion"), say more than each one somewhere in the entry.
    if (toks.length > 1) {
      const phrase = ` ${toks.join(' ')} `;
      if (nameHay.includes(phrase)) s += 120;
      else if (textHay.includes(phrase)) s += 90;
    }
    const d = e.d || {};
    if (e.k === 'passive') s += d.type === 'keystone' ? 25 : d.type === 'notable' ? 15 : d.type === 'attribute' || d.type === 'small' ? -20 : 0;
    if (e.k === 'skill_gem') s += 15;
    if (e.k === 'support_gem') s += 10;
    if (e.k === 'mod') s -= 5;
    return s;
  }

  function rank(list, query, { limit = 10, offset = 0, filter, dedupe = false } = {}) {
    const q = norm(query);
    const toks = tokens(query);
    if (!q) throw new CopilotError('INVALID_ARGS', 'query is empty');
    const lim = Math.max(1, Math.min(MAX_LIMIT, Number(limit) || 10));
    const off = Math.max(0, Number(offset) || 0);
    const hits = [];
    for (const e of list) {
      if (filter && !filter(e)) continue;
      const sc = score(e, q, toks.length ? toks : [q]);
      if (sc > 0) hits.push([sc, e]);
    }
    hits.sort((a, b) => b[0] - a[0] || a[1].n.localeCompare(b[1].n));
    let list2 = hits;
    if (dedupe) {
      // The tree repeats small nodes (same name, same stats): one line with how many there are.
      const seen = new Map();
      list2 = [];
      for (const h of hits) {
        const key = `${h[1].k}|${h[1]._n}|${h[1]._t}`;
        const first = seen.get(key);
        if (first) first[2]++;
        else {
          const row = [h[0], h[1], 1];
          seen.set(key, row);
          list2.push(row);
        }
      }
    }
    return { total: list2.length, offset: off, limit: lim, items: list2.slice(off, off + lim).map(([sc, e, count]) => ({ e, score: Math.round(sc), count: count || 1 })) };
  }

  /**
   * Up to `max` characters of the entry's text around the first place the query shows up (the sentence it is in), so a
   * match at the end of a long description is not cut away.
   */
  function excerpt(text, query, max) {
    const flat = clip(text, 100000);
    if (flat.length <= max || !query) return clip(flat, max);
    const toks = tokens(query).map((t) => t.replace(/[^a-z0-9]/g, '')).filter(Boolean);
    const lower = flat.toLowerCase();
    let at = toks.length > 1 ? lower.search(new RegExp(toks.join('[^a-z0-9]+'))) : -1;
    if (at < 0) for (const t of toks) if ((at = lower.indexOf(t)) >= 0) break;
    if (at < Math.floor(max * 0.6)) return clip(flat, max);
    const sentence = Math.max(flat.lastIndexOf('. ', at), flat.lastIndexOf(' | ', at));
    let from = sentence >= 0 && at - sentence < max * 0.6 ? sentence + 2 : Math.max(0, at - Math.floor(max * 0.3));
    if (flat.length - from < max) from = Math.max(0, flat.length - max + 1);
    return `…${clip(flat.slice(from).replace(/^[|\s]+/, ''), max - 1)}`;
  }

  function summary(e, query, count) {
    const d = e.d || {};
    const out = { id: e.id, kind: e.k, name: e.n };
    if (e.pt) out.name_pt = e.pt;
    if (e.k === 'passive') {
      out.type = d.type;
      if (d.ascendancy) out.ascendancy = d.ascendancy;
    }
    if (e.k === 'mod') {
      out.type = d.type;
      out.level = d.level;
    }
    if (e.k === 'unique') out.base = d.base;
    if (e.k === 'item_base') out.type = d.type;
    if (e.k === 'skill_gem' || e.k === 'support_gem') out.tags = d.tag_string;
    if (e.k === 'guide') out.lang = d.lang;
    const gem = e.k === 'skill_gem' || e.k === 'support_gem';
    out.text = excerpt(gem && e.x ? `${e.t} | ${e.x.replace(/\n/g, ' | ')}` : e.t, query, gem ? 320 : e.k === 'guide' ? 260 : 200);
    if (count > 1) out.same_name_and_text = count;
    out.source = e.src;
    return out;
  }

  function search(query, { kinds, limit, offset } = {}) {
    const s = ensure();
    const wanted = Array.isArray(kinds) && kinds.length ? new Set(kinds) : null;
    const r = rank(s.entries, query, { limit, offset, filter: wanted ? (e) => wanted.has(e.k) : null, dedupe: true });
    return { query, total: r.total, offset: r.offset, limit: r.limit, results: r.items.map(({ e, count }) => summary(e, query, count)), ...versions(s), as_of: s.built_at };
  }

  /** By id, else exact name (English or Portuguese, accents ignored), else the best search hit of that kind. */
  function find(kind, ref, { fuzzy = true } = {}) {
    const s = ensure();
    const key = String(ref ?? '').trim();
    if (!key) throw new CopilotError('INVALID_ARGS', 'name or id is required');
    const byId = s.byId.get(key) || s.byId.get(`${kind === 'unique' ? 'unique:' : kind === 'passive' ? 'passive:' : ''}${key}`);
    if (byId && (!kind || byId.k === kind || (Array.isArray(kind) && kind.includes(byId.k)))) return { e: byId, exact: true };
    const kinds = Array.isArray(kind) ? kind : [kind];
    const exact = (s.byName.get(norm(key)) || []).filter((e) => !kind || kinds.includes(e.k));
    if (exact.length) return { e: exact[0], exact: true, others: exact.slice(1).map((e) => e.id) };
    if (!fuzzy) return null;
    const r = rank(s.entries, key, { limit: 5, filter: (e) => !kind || kinds.includes(e.k) });
    if (!r.items.length) return null;
    return { e: r.items[0].e, exact: false, alternatives: r.items.slice(1).map(({ e }) => e.n) };
  }

  function notFound(what, ref) {
    return new CopilotError('NOT_FOUND', `No ${what} matches "${clip(ref, 80)}".`, { query: String(ref ?? '') });
  }

  function matchNote(m) {
    if (m.exact) return m.others?.length ? { also_matches: m.others } : {};
    return { match: 'closest', alternatives: m.alternatives };
  }

  /** Compatible supports, the ones sharing more tags with the skill first (a hint of relevance, not of strength). */
  function supportsFor(s, gemEntry) {
    const active = { skillTypes: gemEntry.d.skill_types || [], minionSkillTypes: gemEntry.d.minion_skill_types || [] };
    const gemTags = new Set(gemEntry.d.tags || []);
    const overlap = (e) => (e.d.tags || []).filter((t) => t !== 'support' && gemTags.has(t)).length;
    return s.entries
      .filter(
        (e) =>
          e.k === 'support_gem' &&
          canSupport({ requireSkillTypes: e.d.require_skill_types || [], excludeSkillTypes: e.d.exclude_skill_types || [], ignoreMinionTypes: e.d.ignore_minion_types }, active),
      )
      .map((e) => [overlap(e), e])
      .sort((a, b) => b[0] - a[0] || a[1].n.localeCompare(b[1].n))
      .map(([, e]) => e);
  }

  function levelInfo(d, level) {
    const lv = d.levels || {};
    const keys = Object.keys(lv).map(Number);
    if (!keys.length) return null;
    const n = keys.includes(level) ? level : Math.min(Math.max(...keys), Math.max(1, level || 1));
    const l = lv[n] || lv[keys[0]];
    const reqLevel = l?.req ?? 0;
    return {
      level: n,
      level_requirement: reqLevel,
      attribute_requirements: {
        str: gemStatRequirement(reqLevel, d.attribute_split?.str || 0),
        dex: gemStatRequirement(reqLevel, d.attribute_split?.dex || 0),
        int: gemStatRequirement(reqLevel, d.attribute_split?.int || 0),
      },
      cost: l?.cost ?? null,
      ...(l?.mult != null ? { base_multiplier: l.mult } : {}),
      ...(l?.crit != null ? { crit_chance: l.crit } : {}),
    };
  }

  function getSkillGem(ref, { level, includeSupports = true, supportsLimit = 40 } = {}) {
    const s = ensure();
    requirePob(s);
    const m = find(['skill_gem', 'support_gem'], ref);
    if (!m) throw notFound('skill gem', ref);
    const e = m.e;
    const d = e.d;
    const out = {
      id: e.id,
      kind: e.k,
      name: e.n,
      ...(e.pt ? { name_pt: e.pt } : {}),
      ...matchNote(m),
      gem_type: d.gem_type,
      tags: d.tag_string || d.tags.join(', '),
      tier: d.tier,
      max_level: d.max_level,
      ...(d.weapon_requirements ? { weapon_requirements: d.weapon_requirements } : {}),
      ...(d.cast_time != null ? { cast_time_s: d.cast_time } : {}),
      description: e.t,
      ...(d.stat_sets?.length
        ? {
            stat_sets: d.stat_sets,
            stat_sets_note: 'Stat lines as the gem shows them, per part of the skill: `stats` do not change with gem level; `by_level` are the lines that do, at the first and at the natural max gem level.',
          }
        : {}),
      ...(d.quality?.length ? { quality_at_20: d.quality } : {}),
      at_level: levelInfo(d, Number(level) || 1),
      ...(Number(level) ? {} : { at_max_level: levelInfo(d, d.max_level || 20) }),
      source: e.src,
      ...versions(s),
    };
    if (e.k === 'skill_gem' && includeSupports) {
      const list = supportsFor(s, e);
      const lim = Math.max(0, Math.min(200, Number(supportsLimit) || 40));
      out.compatible_supports = {
        total: list.length,
        names: list.slice(0, lim).map((x) => x.n),
        note: 'Computed from PoB2 skill types (same rule as PoB2); other limits (gem levels, lineage, item sources) may apply. Use list_support_gems with skill= to page.',
      };
    }
    if (e.k === 'support_gem') out.supports_skill_types = { require: d.require_skill_types, exclude: d.exclude_skill_types, adds: d.add_skill_types };
    return out;
  }

  function listSupportGems({ tag, skill, query, limit = 20, offset = 0 } = {}) {
    const s = ensure();
    requirePob(s);
    let list = s.entries.filter((e) => e.k === 'support_gem');
    let forSkill = null;
    if (skill) {
      const m = find('skill_gem', skill);
      if (!m) throw notFound('skill gem', skill);
      forSkill = m.e.n;
      list = supportsFor(s, m.e); // already ordered by shared tags
    }
    if (tag) {
      const t = norm(tag);
      list = list.filter((e) => e.d.tags.some((x) => norm(x) === t) || norm(e.d.tag_string).split(' ').includes(t));
    }
    const lim = Math.max(1, Math.min(MAX_LIMIT, Number(limit) || 20));
    const off = Math.max(0, Number(offset) || 0);
    let items;
    let total;
    if (query) {
      const r = rank(list, query, { limit: lim, offset: off });
      total = r.total;
      items = r.items.map(({ e }) => e);
    } else {
      if (!forSkill) list.sort((a, b) => a.n.localeCompare(b.n));
      total = list.length;
      items = list.slice(off, off + lim);
    }
    return {
      ...(forSkill ? { skill: forSkill } : {}),
      ...(tag ? { tag } : {}),
      total,
      offset: off,
      limit: lim,
      results: items.map((e) => ({ name: e.n, ...(e.pt ? { name_pt: e.pt } : {}), tags: e.d.tag_string, text: excerpt(e.t, query, 240) })),
      source: `Path of Building 2 ${s.info?.pob_version || ''} (Data/Gems.lua, Data/Skills/sup_*.lua)`,
      ...versions(s),
    };
  }

  function passiveOut(e, m) {
    const d = e.d;
    return {
      id: e.id,
      node_id: d.node_id,
      name: e.n,
      ...(m ? matchNote(m) : {}),
      type: d.type,
      ...(d.ascendancy ? { ascendancy: d.ascendancy } : {}),
      stats: d.stats,
      ...(d.anoint_recipe ? { anoint_recipe: d.anoint_recipe } : {}),
      ...(d.anoint_recipe_tree ? { anoint_recipe_from_tree: d.anoint_recipe_tree } : {}),
      ...(d.flavour ? { flavour: clip(d.flavour, 200) } : {}),
      tree_version: d.tree_version,
      source: e.src,
    };
  }

  function getPassiveNode(ref) {
    const s = ensure();
    requirePob(s);
    const key = String(ref ?? '').trim();
    const e = /^\d+$/.test(key) ? s.byId.get(`passive:${key}`) : null;
    if (e) return { ...passiveOut(e), ...versions(s) };
    const m = find('passive', key);
    if (!m) throw notFound('passive node', ref);
    return { ...passiveOut(m.e, m), ...versions(s) };
  }

  function searchPassives(query, { type, ascendancy, limit = 10, offset = 0 } = {}) {
    const s = ensure();
    requirePob(s);
    const asc = ascendancy ? norm(ascendancy) : null;
    const filter = (e) => e.k === 'passive' && (!type || type === 'any' || e.d.type === type) && (!asc || norm(e.d.ascendancy || '') === asc);
    const r = rank(s.entries, query, { limit, offset, filter });
    return {
      query,
      total: r.total,
      offset: r.offset,
      limit: r.limit,
      results: r.items.map(({ e }) => ({ node_id: e.d.node_id, name: e.n, type: e.d.type, ...(e.d.ascendancy ? { ascendancy: e.d.ascendancy } : {}), stats: clip(e.t, 200) })),
      source: `Path of Building 2 ${s.info?.pob_version || ''} (TreeData/${s.info?.tree_version || '?'})`,
      ...versions(s),
    };
  }

  function getItemBase(ref) {
    const s = ensure();
    requirePob(s);
    const m = find('item_base', ref);
    if (!m) throw notFound('item base', ref);
    const { e } = m;
    const d = e.d;
    const out = { id: e.id, name: e.n, ...(e.pt ? { name_pt: e.pt } : {}), ...matchNote(m), type: d.type };
    if (d.sub_type) out.sub_type = d.sub_type;
    if (d.implicit) out.implicit = d.implicit;
    if (d.req && Object.keys(d.req).length) out.requirements = d.req;
    for (const k of ['armour', 'weapon', 'flask', 'charm']) if (d[k]) out[k] = d[k];
    out.tags = d.tags.filter((t) => t !== 'default');
    return { ...out, source: e.src, ...versions(s) };
  }

  function getUniqueItem(ref) {
    const s = ensure();
    requirePob(s);
    const m = find('unique', ref);
    if (!m) throw notFound('unique item', ref);
    const { e } = m;
    const d = e.d;
    const out = { name: e.n, ...(e.pt ? { name_pt: e.pt } : {}), ...matchNote(m), base: d.base, ...(d.base_pt ? { base_pt: d.base_pt } : {}) };
    for (const k of ['level', 'league', 'source', 'grants_skill', 'limited_to', 'variant']) if (d[k] != null) out[k === 'level' ? 'level_requirement' : k] = d[k];
    out.implicits = d.implicits;
    out.explicits = d.explicits;
    out.note = 'Mod ranges as PoB2 lists them (newest variant). Price: use the market tools.';
    return { ...out, source: e.src, ...versions(s) };
  }

  function searchMods(query, { itemTag, type, source, limit = 15, offset = 0 } = {}) {
    const s = ensure();
    requirePob(s);
    const tag = itemTag ? norm(itemTag).replace(/ /g, '_') : null;
    const ty = type ? String(type).toLowerCase() : null;
    const filter = (e) => e.k === 'mod' && (!ty || e.d.type.toLowerCase() === ty) && (!source || e.d.source === source) && (!tag || e.d.rolls_on.includes(tag));
    const r = rank(s.entries, query, { limit, offset, filter });
    return {
      query,
      total: r.total,
      offset: r.offset,
      limit: r.limit,
      results: r.items.map(({ e }) => ({ id: e.id, text: e.d.text, type: e.d.type, ...(e.d.affix ? { affix: e.d.affix } : {}), level: e.d.level, group: e.d.group, rolls_on: e.d.rolls_on.slice(0, 12), ...(e.d.rolls_on.length > 12 ? { rolls_on_more: e.d.rolls_on.length - 12 } : {}), source: e.src })),
      ...versions(s),
    };
  }

  function versionInfo() {
    const s = ensure();
    let dataAge = null;
    if (s.program) {
      try {
        const st = fs.statSync(path.join(s.program, 'Data', 'Gems.lua'));
        dataAge = new Date(st.mtimeMs).toISOString();
      } catch {
        /* unknown */
      }
    }
    return {
      pob_found: !!s.program,
      pob_version: s.info?.pob_version ?? null,
      pob_release_date: s.info?.pob_release_date ?? null,
      game_version: s.info?.game_version ?? null,
      tree_version: s.info?.tree_version ?? null,
      tree_versions: s.info?.tree_versions ?? [],
      pob_data_files_modified: dataAge,
      app_version: s.app_version,
      index_built_at: s.built_at,
      index_from_cache: s.from_cache,
      counts: s.counts,
      classes: s.info?.classes ?? [],
      sources: [
        s.program ? 'Path of Building 2 (player folder): Data/Gems.lua, Data/Skills, Data/Bases, Data/Uniques, Data/Mod*.lua, TreeData' : 'Path of Building 2: NOT FOUND (gems, passives, items and mods unavailable)',
        'App: renderer/public/data/names-pt.json and gem-names-pt.json (Portuguese names, from poe2db.tw)',
        content ? 'App: content/guides (guides in pt-BR and en)' : 'App guides: not available in this build',
      ],
      notes: ['game_version is the newest passive tree PoB2 ships (TreeData folder name); PoB2 may lag a game patch by days.'],
      as_of: new Date(now()).toISOString(),
    };
  }

  return {
    ensure,
    warm,
    search,
    find: (kind, ref) => {
      const m = find(kind, ref, { fuzzy: false });
      return m ? summary(m.e) : null;
    },
    getSkillGem,
    listSupportGems,
    getPassiveNode,
    searchPassives,
    getItemBase,
    getUniqueItem,
    searchMods,
    versionInfo,
    KINDS,
  };
}

module.exports = { createKnowledge, canSupport, typeExpressionMatches, gemStatRequirement, KINDS, INDEX_FORMAT };
