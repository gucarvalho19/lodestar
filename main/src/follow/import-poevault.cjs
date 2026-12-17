'use strict';
// PoE Vault guides: the build comes from the guide's own planner (tree with weapon sets, gems, gear) or, in older guides,
// from the pobb.in link they carry.
const zlib = require('node:zlib');
const { HOSTS, classifyInput } = require('./import-input.cjs');
const { fail } = require('./follow-errors.cjs');
const model = require('./follow-model.cjs');
const common = require('./import-common.cjs');
const { pairStages } = require('./pob-follow.cjs');
const paste = require('./import-paste.cjs');

const RE_POBBIN_LINK = /https?:\/\/(?:www\.)?pobb\.in\/(?:pob\/)?([A-Za-z0-9_-]{1,80})/;
// The planner embed inside the guide's page data: {"embedUrl":"<uid>"} (quotes escaped in the page script).
const RE_PLANNER_UID = /embedUrl\\*"\s*:\s*\\*"([A-Za-z0-9_-]{6,40})\\*"/;
const RE_PLANNER_LINK = /build-planner\?uid=([A-Za-z0-9_-]{6,40})/;
const RE_DATA_VERSION = /^\d+(?:\.\d+){1,4}$/;
const MAX_PLAN_BYTES = 2 * 1024 * 1024;
const WEAPON_SLOTS = { weapon1: 'weapon', offhand1: 'offhand' };

const arr = (v) => (Array.isArray(v) ? v : []);
const cap = (s) => String(s || '').replace(/^\w/, (c) => c.toUpperCase());

function pobLinkFromGuide(html) {
  const id = RE_POBBIN_LINK.exec(String(html || ''))?.[1];
  return id ? `https://pobb.in/${id}` : null;
}

function plannerUidFromGuide(html) {
  const text = String(html || '');
  return RE_PLANNER_UID.exec(text)?.[1] || RE_PLANNER_LINK.exec(text)?.[1] || null;
}

// The planner keeps the whole build in its address: base64 of brotli-compressed JSON.
function decodePlan(hash) {
  let json;
  try {
    const raw = zlib.brotliDecompressSync(Buffer.from(String(hash).replace(/ /g, '+'), 'base64'), {
      maxOutputLength: MAX_PLAN_BYTES,
    });
    json = JSON.parse(raw.toString('utf8'));
  } catch {
    fail('invalid');
  }
  if (!json || !Array.isArray(json.vs) || !json.vs.length) fail('invalid');
  return json;
}

// an = [[node, set]]: set 1 or 2 = only with that weapon set.
function treeOf(spec) {
  const pairs = arr(spec?.an).filter((p) => Array.isArray(p) && Number.isInteger(p[0]) && p[0] > 0);
  if (!pairs.length) return null;
  const nodes = [...new Set(pairs.map((p) => p[0]))];
  const ids = (want) => pairs.filter((p) => p[1] === want).map((p) => p[0]);
  return { version: '', nodes, ...model.treeSets({ set1: ids(1), set2: ids(2) }) };
}

// A slot entry: planner number (older plans, looked up in gemIndex), game id, or { id, level }.
// The first gem of a slot is the skill, the rest its supports.
function gemOf(entry, gemIndex) {
  const raw = typeof entry === 'number' ? gemIndex.get(entry) : typeof entry === 'string' ? entry : entry?.id;
  if (typeof raw !== 'string' || !raw) return null;
  const level = Number.isInteger(entry?.level) && entry.level > 0 && entry.level <= 40 ? entry.level : null;
  return { gameId: raw, level };
}

function groupsOf(skillSet, gemIndex) {
  return arr(skillSet?.slots)
    .map((slot) => ({
      label: '',
      enabled: true,
      gems: arr(slot)
        .map((entry, i) => {
          const gem = gemOf(entry, gemIndex);
          if (!gem) return null;
          const known = common.gemById(gem.gameId);
          return {
            name: known?.name || common.humanizeGameId(gem.gameId),
            support: known ? known.support : i > 0,
            level: gem.level,
            gameId: gem.gameId,
          };
        })
        .filter(Boolean),
    }))
    .filter((g) => g.gems.length);
}

// "+# to maximum Life" + rolled [47] → "+47 to maximum Life".
function modText(m) {
  const rolled = arr(m?.ro);
  let k = 0;
  return String(m?.k || '').replace(/#/g, () => (k < rolled.length ? String(rolled[k++]) : '#'));
}

function itemOf(slot, it) {
  const mods = it?.m || {};
  const implicits = ['enchant', 'implicit'].flatMap((g) => arr(mods[g]).map(modText));
  const explicits = ['fractured', 'explicit', 'crafted'].flatMap((g) => arr(mods[g]).map(modText));
  return {
    slot,
    name: String(it?.n || ''),
    base: String(it?.b || ''),
    rarity: String(it?.r || ''),
    mods: [...implicits, ...explicits].filter(Boolean),
    implicitCount: implicits.length,
  };
}

// Gear of weapon set 1 only (like PoB and Maxroll); flasks and charms have no slot here.
function itemsOf(gear) {
  const out = [];
  for (const [raw, it] of Object.entries(gear?.s || {})) {
    const slot = model.slotOf(raw);
    if (slot && it) out.push(itemOf(slot, it));
  }
  for (const [raw, it] of Object.entries(gear?.ws?.set1 || {})) {
    if (WEAPON_SLOTS[raw] && it) out.push(itemOf(WEAPON_SLOTS[raw], it));
  }
  return out.filter((i) => i.name || i.base || i.mods.length);
}

function stagesOfVariant(v, index, gemIndex) {
  const skills = arr(v?.s).map((s) => ({ ...s, title: String(s?.name || '') }));
  const trees = arr(v?.t?.ts).map((t) => ({ ...t, title: String(t?.n || '') }));
  const pairs = skills.length || trees.length ? pairStages(skills, trees, []) : [{ title: '' }];
  const name = String(v?.n || '');
  const items = itemsOf(v?.g);
  return pairs.map((p, i) => {
    const sub = pairs.length > 1 && p.title !== name ? p.title : '';
    return model.makeStage({
      id: `${index + 1}.${i + 1}`,
      title: sub && name ? `${name}: ${sub}` : name || sub,
      groups: groupsOf(p.skills, gemIndex),
      tree: treeOf(p.spec),
      items,
    });
  });
}

// plan = the decoded planner JSON; gemIndex = Map(planner number → game id).
function buildFromPlan(plan, gemIndex, opts = {}) {
  const stages = arr(plan.vs).flatMap((v, i) => stagesOfVariant(v, i, gemIndex));
  return model.makeBuild({
    id: opts.id,
    name: opts.name || cap(plan.asc) || cap(plan.cls),
    className: cap(plan.cls),
    ascendancy: cap(plan.asc),
    sourceKind: 'poevault',
    sourceUrl: opts.sourceUrl,
    importedAt: opts.importedAt,
    stages,
  });
}

// Runs in the planner page once it wrote the build hash into its address. Older plans name gems by number: the gem lists
// are read from inside the page (plain requests to them are blocked), next to the data files the page itself loaded:
// { hash, gems: { <data version>: [[number, game id]] } }.
const PLANNER_STATE_JS = `(async () => {
  const hash = new URL(location.href).searchParams.get('hash');
  // The page may rewrite its address while it fills the build: only a hash seen twice in a row counts.
  const seen = window.__gdeHash;
  window.__gdeHash = hash;
  if (!hash || hash !== seen) return '';
  const dirs = new Map();
  for (const e of performance.getEntriesByType('resource')) {
    const m = /^(https:\\/\\/(?:wp|static)\\.icy-veins\\.com\\/(?:wp\\/)?static\\/poe\\/data\\/([\\d.]+)\\/)/.exec(e.name);
    if (m && !dirs.has(m[2])) dirs.set(m[2], m[1]);
  }
  const gems = {};
  for (const [ver, dir] of dirs) {
    for (const file of ['skill_gems.json', 'support_gems.json']) {
      const list = await fetch(dir + file).then((r) => (r.ok ? r.json() : [])).catch(() => []);
      if (Array.isArray(list) && list.length) gems[ver] = (gems[ver] || []).concat(list.map((g) => [g.idx, g.id]));
    }
  }
  return JSON.stringify({ hash, gems });
})()`;

function hasNumberedGems(plan) {
  return arr(plan.vs).some((v) => arr(v?.s).some((s) => arr(s?.slots).some((slot) => arr(slot).some((g) => typeof g === 'number'))));
}

function gemIndexOf(pairs) {
  const index = new Map();
  for (const p of arr(pairs)) if (Array.isArray(p) && Number.isInteger(p[0]) && typeof p[1] === 'string') index.set(p[0], p[1]);
  return index;
}

// pageUrl = the planner with ?uid= or ?hash=; the page turns a uid into the hash after loading.
async function planFromPage(pageUrl, deps) {
  const found = await deps.pageCapture('poevault', pageUrl, {
    stateJs: PLANNER_STATE_JS,
    pick: (json) => (typeof json?.hash === 'string' && json.hash && json.gems ? json : null),
  });
  if (!found) fail('not-found');
  const plan = decodePlan(found.hash);
  const ver = RE_DATA_VERSION.test(String(plan.ver || '')) ? plan.ver : '';
  // The plan's own data version, else the newest list the page loaded.
  const versions = Object.keys(found.gems).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  const gemIndex = gemIndexOf(found.gems[ver] || found.gems[versions.at(-1)]);
  // An older plan names its gems by number: without the lists it would import with no gems at all.
  if (!gemIndex.size && hasNumberedGems(plan)) fail('network');
  return { plan, gemIndex };
}

async function importPlan(pageUrl, opts, deps, sourceUrl) {
  const { plan, gemIndex } = await planFromPage(pageUrl, deps);
  const build = buildFromPlan(plan, gemIndex, { ...opts, sourceUrl });
  if (!build.stages.length) fail('invalid');
  return build;
}

const plannerUrl = (uid) => `https://www.poe-vault.com/poe2/tools/build-planner?uid=${uid}`;

// target from classifyInput: a planner link (uid or hash).
async function importPoeVaultPlanner(target, opts, deps) {
  const pageUrl = target.uid
    ? plannerUrl(target.uid)
    : `https://www.poe-vault.com/poe2/tools/build-planner?hash=${encodeURIComponent(target.hash)}`;
  return importPlan(pageUrl, opts, deps, target.url);
}

// Only on the player's request: one guide page, then the PoB it links to (gem levels, every stage) or else its planner.
async function importPoeVault(target, opts, deps) {
  const html = await deps.fetchText(target.url, { hosts: [HOSTS.poevault], accept: 'text/html' });
  const link = pobLinkFromGuide(html);
  const pob = link ? classifyInput(link) : null;
  if (pob?.kind === 'paste') return paste.importPaste({ ...pob, sourceKind: 'poevault', url: target.url }, opts, deps);
  const uid = plannerUidFromGuide(html);
  if (!uid) fail('no-pob');
  return importPlan(plannerUrl(uid), opts, deps, target.url);
}

Object.assign(exports, {
  pobLinkFromGuide,
  plannerUidFromGuide,
  decodePlan,
  buildFromPlan,
  importPoeVault,
  importPoeVaultPlanner,
});
