'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
// The mock keeps real player notes (same limits, errors and events as the app), in <dataDir>/mock-notes.
const { createNotes, createPlayerNotesApi } = require('../notes/notes.cjs');
const { CopilotError } = require('../errors.cjs');
const { pobVersionInfo, parseVersion, compareVersions } = require('../../pob/pob-versions.cjs');
const { createPoe2db } = require('../knowledge/poe2db.cjs');
const { resultInfo, summarizeData } = require('../agent/tool-gate.cjs');
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The PoE2DB lookup of the simulated backend: the real service (knowledge/poe2db.cjs: cache, usage, last_error, the
 * two dates) over a network that does not exist. Nothing leaves the computer and no real key is ever checked:
 * - a key that has "invalid" in it, or is "fc-" followed only by zeros, is refused like a revoked one (401);
 * - any other key is accepted, with a made-up balance;
 * - every page is the same invented text (nothing from poe2db.tw), "copied" two hours before the request, 1 credit.
 */
function createMockPoe2db({ dataDir, enabled, getKey }) {
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const fetchImpl = async (url, init = {}) => {
    const key = String(init.headers?.Authorization || '').replace(/^Bearer\s+/, '');
    if (/invalid/i.test(key) || /^fc-0+$/.test(key)) return json({ success: false, error: 'Unauthorized: Invalid token' }, 401);
    if (String(url).endsWith('/v2/team/credit-usage')) return json({ success: true, data: { remainingCredits: 500, planCredits: 1000 } });
    const page = JSON.parse(init.body).url;
    const name = decodeURIComponent(page.split('/').pop()).replace(/_/g, ' ');
    const markdown = `${name}\n\nMOCK page, invented by the simulated backend.\n\nLife\n\n321%\n\nResistance\n\n![IconEnemyResistanceFire](https://cdn.poe2db.tw/image/x/f.webp)12%![IconEnemyResistanceCold](https://cdn.poe2db.tw/image/x/c.webp)34%\n`;
    return json({ success: true, data: { markdown, metadata: { title: `${name} - PoE2DB`, statusCode: 200, url: page, cacheState: 'hit', cachedAt: new Date(Date.now() - 2 * 3600_000).toISOString(), creditsUsed: 1 } } });
  };
  return createPoe2db({ dataDir: path.join(dataDir || require('node:os').tmpdir(), 'mock-poe2db'), fetchImpl, enabled, getKey, sleep: async () => {} });
}
/**
 * The knowledge-base freshness of the simulated backend (D34): the real services (knowledge/patches.cjs,
 * pob-release.cjs, freshness.cjs) over a network that does not exist. Nothing leaves the computer; every version,
 * date, note and changelog line is invented here (nothing from the wiki, Steam or the PoB2 repository). The made-up
 * state is the interesting one: a PoB2 newer than the simulated one is "published", and two "patches" came out after
 * the simulated PoB2.
 * The official forum (D37) is the real service too (knowledge/forum.cjs) over a Firecrawl that does not exist: with
 * its switch on and a (simulated) key saved, it "reads" two invented posts, one of them a hotfix only it has.
 */
function createMockFreshness({ dataDir, pobVersion, enabled, forum: forumOptions = null }) {
  const { createForum } = require('../knowledge/forum.cjs');
  const { createWiki } = require('../knowledge/wiki.cjs');
  const { createPatches } = require('../knowledge/patches.cjs');
  const { createPobRelease } = require('../knowledge/pob-release.cjs');
  const { createFreshness } = require('../knowledge/freshness.cjs');
  const day = (ago) => new Date(Date.now() - ago * 86_400_000);
  const long = (d) => d.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' });
  const short = (d) => d.toISOString().slice(0, 10);
  const VERSIONS = [
    ['9.1.0c', 2, '<h3>Skill Changes</h3><ul><li>Mock Nova: invented radius lowered to 6 units.</li></ul><h3>Bug Fixes</h3><ul><li>Fixed an invented crash in the mock hideout.</li></ul>'],
    ['9.1.0b', 5, '<ul><li>Fixed Mock Dart not showing its invented trail.</li></ul>'],
    ['9.1.0', 12, '<h3>Skill Changes</h3><ul><li>Mock Nova: now has an invented radius of 7 units.<ul><li>Its invented cooldown is 2 seconds.</li></ul></li><li>Mock Dart: deals 12% more invented damage.</li></ul>'],
  ];
  const pages = Object.fromEntries(
    VERSIONS.map(([v, ago, body], i) => [
      `Version ${v}`,
      { pageid: 100 + i, revid: 1000 + i, timestamp: day(ago).toISOString(), html: `<table class="wikitable successionbox"><tr><td><b>${v}</b><br />${long(day(ago))}</td></tr></table><h2>Patch notes</h2><p>MOCK note, invented by the simulated backend.</p>${body}` },
    ]),
  );
  pages['Version history'] = { pageid: 99, revid: 999, timestamp: day(2).toISOString(), html: `<ul>${VERSIONS.map(([v, ago]) => `<li>${long(day(ago))} - Version ${v}</li>`).join('')}</ul>` };
  const published = '9.9.0';
  const reply = (status, text) => new Response(text, { status });
  const fetchImpl = async (url) => {
    const u = new URL(url);
    if (u.hostname === 'www.poe2wiki.net') {
      if (u.searchParams.get('generator') === 'allpages') {
        return reply(200, JSON.stringify({ batchcomplete: true, query: { pages: Object.entries(pages).map(([title, p]) => ({ pageid: p.pageid, title, revisions: [{ revid: p.revid, timestamp: p.timestamp }] })) } }));
      }
      const hit = Object.entries(pages).find(([, p]) => String(p.revid) === u.searchParams.get('oldid'));
      return reply(200, JSON.stringify(hit ? { parse: { title: hit[0], pageid: hit[1].pageid, revid: hit[1].revid, text: hit[1].html } } : { error: { code: 'nosuchrevid' } }));
    }
    if (u.hostname === 'api.steampowered.com') {
      return reply(200, JSON.stringify({ appnews: { newsitems: [{ gid: '1', title: 'MOCK announcement about 9.1.0c', url: 'https://store.steampowered.com/news/app/0/view/1', author: 'mock', contents: 'Invented by the simulated backend.', date: Math.floor(day(2).getTime() / 1000) }] } }));
    }
    if (u.pathname.endsWith('/manifest.xml')) return reply(206, `<PoBVersion>\n\t<Version number="${published}" />`);
    if (u.pathname.endsWith('/changelog.txt')) {
      return reply(206, `VERSION[${published}][${short(day(1)).replace(/-/g, '/')}]\n\n--- New to Path of Building ---\n* MOCK: invented support for the 9.1.0c changes\n* MOCK: invented fix\n\nVERSION[${pobVersion}][${short(day(9)).replace(/-/g, '/')}]\n\n* MOCK: older invented entry\n`);
    }
    return reply(404, 'mock');
  };
  const root = path.join(dataDir || require('node:os').tmpdir(), 'mock-freshness');
  // A first run starts as if the player had last seen 9.1.0b, so the "new patch" notice has something to show.
  const seen = path.join(root, 'copilot', 'freshness.json');
  try {
    if (!fs.existsSync(seen)) {
      fs.mkdirSync(path.dirname(seen), { recursive: true });
      fs.writeFileSync(seen, JSON.stringify({ v: 1, checked_at: 0, attempted_at: 0, ack: { game: '9.1.0b', pob: null } }));
    }
  } catch {
    /* without the file the first list is the starting point, as in the app */
  }
  const sleep = async () => {};
  // Invented posts, in the shape the forum's pages have: [id, title, days ago, body].
  const POSTS = [
    ['901', '9.1.0c Hotfix', 1, '<ul><li>MOCK: fixed an invented crash when Mock Nova hit an invented wall.</li></ul>'],
    ['900', '9.1.0c Patch Notes', 2, '<h3>Skill Changes</h3><ul><li>Mock Nova: invented radius lowered to 6 units.</li></ul>'],
  ];
  const stamp = (ago) => `<span title="${long(day(ago))} at 4:00:00 PM">mock</span>`;
  const firecrawlFetch = async (_url, init = {}) => {
    const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    const key = String(init.headers?.Authorization || '').replace(/^Bearer\s+/, '');
    if (/invalid/i.test(key) || /^fc-0+$/.test(key)) return json({ success: false, error: 'Unauthorized: Invalid token' }, 401);
    const page = JSON.parse(init.body).url;
    const id = /\/community\/post\/(\d+)$/.exec(page)?.[1];
    const post = POSTS.find((p) => p[0] === id);
    const html = post
      ? `<div class="post"><div class="patch-notes"><div class="user-content patch-notes__content"><h2 class="anchored-heading">${post[1]}</h2><p>MOCK post, invented by the simulated backend.</p>${post[3]}</div></div><div class="patch-notes-footer"><h3 class="contribution-header contribution-header--theme-staff">Posted by <span class="profile-link profile-link--theme-staff">Mock_Staff</span>${stamp(post[2])}</h3></div><div class="post__form"></div><div id="comments" class="comment-list"></div></div>`
      : `<h2 class="subcategory-banner feed__banner">Patch Notes</h2>${POSTS.map((p) => `<div class="feed-item feed__post"><a href="https://pathofexile2.com/community/post/${p[0]}" class="default-feed"><h2 class="default-feed__title">${p[1]}</h2></a><div class="feed-author default-feed__author"><span>Posted by <span class="profile-link profile-link--theme-staff">Mock_Staff</span> ${stamp(p[2])}</span></div></div>`).join('')}`;
    return json({ success: true, data: { html, metadata: { statusCode: 200, url: page, creditsUsed: 1 } } });
  };
  const forum = createForum({ dataDir: root, fetchImpl: firecrawlFetch, enabled: forumOptions?.enabled ?? false, getKey: forumOptions?.getKey, sleep });
  const wiki = createWiki({ dataDir: root, fetchImpl, sleep, userAgent: 'Lodestar-mock' });
  const patches = createPatches({ dataDir: root, wiki, forum, fetchImpl, sleep, userAgent: 'Lodestar-mock' });
  const pobRelease = createPobRelease({ dataDir: root, fetchImpl, userAgent: 'Lodestar-mock' });
  const repoe = { isEnabled: () => true, status: () => ({ enabled: true, game_version: '9.1.0', version_checked_at: new Date().toISOString(), tables: { keyword: { game_version: '9.1.0' } }, last_error: null }) };
  const freshness = createFreshness({ dataDir: root, patches, pobRelease, repoe, pobInfo: () => ({ version: pobVersion, date: short(day(4)) }), enabled, active: () => true });
  return { patches, freshness, forum };
}
const PATCH_TOOLS = ['list_game_patches', 'get_patch_notes', 'search_patch_notes'];
const initial = {
  dps: 48760,
  ehp: 14320,
  life: 1940,
  es: 820,
  mana: 1150,
  spirit: 100,
  fire: 89,
  cold: 75,
  lightning: 68,
  chaos: 24,
  maxHit: 6820,
  str: 82,
  dex: 107,
  int: 196,
};
const upgraded = { ...initial, dps: 52300, ehp: 13750, cold: 65 };
/** What every craft answer carries (D19): where the weights come from and that the chance is an estimate. */
const MOCK_CRAFT_WEIGHTS = {
  weights_source: 'poe2db.tw, community estimate (data of 2026-12-10)',
  weights_kind: 'community_estimate',
  source: 'MOCK',
  as_of: '2026-12-10',
  warnings: ['WEIGHTS_ARE_ESTIMATES: the chance uses modifier weights estimated by the community; the game does not publish weights.'],
};
const tools = [
  'import_build',
  'list_builds',
  'load_build',
  'export_build',
  'get_build_summary',
  'simulate_item',
  'compare_builds',
  'save_revision',
  'list_revisions',
  'restore_revision',
  'get_market_prices',
  'create_progression_plan',
  'get_engine_status',
  'list_skills',
  'validate_build',
  'export_build_planner',
  'list_notes',
  'add_note',
  'update_note',
  'remove_note',
  'get_craft_pool',
  'list_craft_materials',
  'estimate_craft_step',
  'list_build_classes',
  'create_build',
  'list_scenarios',
  'run_scenario_matrix',
  'get_scenario_matrix',
  'apply_quest_rewards',
];
// Mock build ids are UUIDs; the notes want the app's id format (lower case, digits, dashes), which a UUID already is.
//
// PoB2 version (docs/copiloto/integracao-ui.md §2.3): the simulated PoB2 takes its version from the first version
// number written in the folder path of the settings ("C:\\PoB2-0.27.0" is 0.27.0), then from
// LODESTAR_COPILOT_MOCK_POB_VERSION, then 0.26.0. Saving a path with another number is a version change: the last
// version seen is kept in <dataDir>/mock-pob.json, as the engine keeps it in config.json. While the version is not a
// checked one, the build has one gem the PoB2 "does not know" (list_skills, validate_build, export_build_planner).
// Invented classes and one invented scenario matrix (not game data), with the fields of the real tools
// (tools/build-tools.cjs list_build_classes and create_build; tools/lab-scenarios.cjs matrixForModel).
const MOCK_CLASSES = [
  { id: 1, name: 'Arcanista', ascendancies: ['Guardiã da Tormenta', 'Tecelã de Prismas'] },
  { id: 2, name: 'Sentinela', ascendancies: ['Forjador', 'Baluarte'] },
];
function mockMatrix(b) {
  const cell = (scenario, dmg, def, extra = {}) => ({
    scenario,
    status: 'simulated',
    damage: Math.round(b.stats.dps * (1 + dmg / 100)),
    damage_field: 'CombinedDPS',
    ehp: Math.round(b.stats.ehp * (1 + def / 100)),
    life: b.stats.life,
    energy_shield: b.stats.es ?? 0,
    resists: { fire: b.stats.fire, cold: b.stats.cold, lightning: b.stats.lightning, chaos: b.stats.chaos },
    ...extra,
  });
  const ref = (dmg, def) => ({ vs_reference: { damage_pct: dmg, defense_pct: def } });
  return {
    matrix: 'mx-mock0001',
    title: `${b.name}: map / pinnacle / what if`,
    build: { id: b.id, name: b.name, revision: 'r1', branch: 'main' },
    reference_scenario: 'map',
    scenarios: [
      { name: 'map', status: 'simulated', origin: 'preset', definition: { name: 'map', enemy: 'map' }, hypothetical: false, enemy: { enemyIsBoss: 'None' } },
      { name: 'pinnacle', status: 'simulated', origin: 'preset', definition: { name: 'pinnacle', enemy: 'pinnacle' }, hypothetical: false, enemy: { enemyIsBoss: 'Pinnacle' } },
      {
        name: 'what if (mock)',
        status: 'unsupported',
        origin: 'inline',
        definition: { name: 'what if (mock)', enemy: 'map', custom_modifiers: ['20% more Damage (mock)', 'Sparks hum a tune (mock)'] },
        hypothetical: true,
        modifiers: [
          { line: '20% more Damage (mock)', status: 'recognized' },
          { line: 'Sparks hum a tune (mock)', status: 'unsupported', reason: 'NOT_RECOGNIZED' },
        ],
        enemy: { enemyIsBoss: 'None' },
      },
    ],
    rows: [{ variant: 'base', title: 'Base', kind: 'base', cells: [cell('map', 0, 0), cell('pinnacle', -18, -6, ref(-18, -6)), { ...cell('what if (mock)', 20, 0, ref(20, 0)), status: 'unsupported' }] }],
    hypothetical: true,
    counts: { cells: 3, measured: 3, not_verified: 1, not_measured: 0 },
    summary: '3 of 3 cells measured by PoB2, 1 of them not verified (a modifier line or config key PoB2 did not read is left out of their numbers): 1 row(s) x 3 scenario(s) (includes hypothetical modifiers)',
    view: { type: 'scenario_matrix', build: b.id, matrix: 'mx-mock0001' },
    warnings: [],
  };
}
const MOCK_GEM = { group: 1, gem_index: 2, name: 'Lightning Penetration', enabled: true, message: 'Unrecognised gem name' };
// Campaign quest rewards (docs/decisoes.md D36): from 0.27.0 on, the simulated PoB2 "does not count" them for a build
// until apply_quest_rewards is saved (same fields as the real tool, invented numbers).
const MOCK_QUEST_SINCE = '0.27.0';
const MOCK_QUEST = { life: 100, spirit: 100, fire: 10 };
function createCopilot({ dataDir, pobPath = '', env = process.env, poe2db = null, forum = null, freshness: freshnessOn = true } = {}) {
  const builds = new Map();
  let active = '';
  const root = dataDir || require('node:os').tmpdir();
  const fromPath = /(\d+\.\d+(?:\.\d+)?)/.exec(String(pobPath || ''))?.[1];
  const fromEnv = parseVersion(env.LODESTAR_COPILOT_MOCK_POB_VERSION) ? String(env.LODESTAR_COPILOT_MOCK_POB_VERSION).trim() : '';
  const version = fromPath || fromEnv || '0.26.0';
  const pob = { path: String(pobPath || '') || 'C:\\PoB2 (mock)', source: 'mock', version, layout: 'installed', ...pobVersionInfo(version) };
  const seenFile = path.join(root, 'mock-pob.json');
  const readSeen = () => {
    try {
      const seen = JSON.parse(fs.readFileSync(seenFile, 'utf8'));
      return seen && typeof seen.version === 'string' ? seen : null;
    } catch {
      return null;
    }
  };
  const writeSeen = (seen) => {
    try {
      fs.mkdirSync(root, { recursive: true });
      fs.writeFileSync(seenFile, JSON.stringify(seen));
    } catch {
      /* the notice is a convenience: a folder that cannot be written only loses it */
    }
  };
  const pobChange = () => {
    let seen = readSeen();
    if (!seen) writeSeen((seen = { version, previous: null, changed_at: null }));
    else if (compareVersions(seen.version, version) !== 0) writeSeen((seen = { version, previous: seen.version, changed_at: new Date().toISOString() }));
    return seen.previous ? { from: seen.previous, to: seen.version, at: seen.changed_at || null } : null;
  };
  const questOld = compareVersions(version, MOCK_QUEST_SINCE) >= 0;
  const questState = (b) =>
    questOld && b && !b.questFixed ? { code: 'QUEST_REWARDS_NOT_ALLOCATED', evidence: 'legacy_config', mode: 'custom_mods', rewards: 3, tree_version: '0_4', legacy_inputs: 2, legacy: true, pob_version: version } : null;
  const questWarnings = (b) => (questState(b) ? ['QUEST_REWARDS_NOT_ALLOCATED: the build was saved before PoB2 0.27.0; its campaign quest rewards are NOT counted (MOCK).'] : []);
  const engineStatus = () => {
    const change = pobChange();
    const affected = [...builds.values()].filter((b) => questState(b));
    return {
      pob,
      pob_error: null,
      pob_change: change && affected.length ? { ...change, quest_rewards: { code: 'QUEST_REWARDS_NOT_ALLOCATED', builds: affected.length, names: affected.slice(0, 5).map((b) => b.name) } } : change,
      build_source: 'mock',
      build_count: builds.size,
    };
  };
  const unknownGems = () => (pob.tested === 'yes' ? [] : [MOCK_GEM]);
  const gemWarnings = () =>
    unknownGems().map((g) => `UNRECOGNIZED_GEMS: PoB2 ${version} does not know this gem of the build: '${g.name}' (skill group ${g.group}, gem ${g.gem_index}). It counts for nothing in the numbers.`);
  const noteStore = createNotes({
    dir: path.join(dataDir || require('node:os').tmpdir(), 'mock-notes'),
    builds: {
      resolve(ref) {
        const b = builds.get(ref || active);
        if (!b) throw new CopilotError(ref ? 'NOT_FOUND' : 'NO_BUILD_LOADED', ref ? 'Build not found.' : 'No active build.');
        return { id: b.id, name: b.name };
      },
      has: (id) => builds.has(id),
    },
  });
  const kb = createMockFreshness({ dataDir: root, pobVersion: version, enabled: freshnessOn, forum });
  // As the app does when the window asks for the status: a check when one is due (and the switch is on).
  kb.freshness.start();
  const toolbox = {
    // The two PoE2DB tools exist only with the switch on and a key saved, as in the app.
    list: () => [...tools, ...PATCH_TOOLS, ...(poe2db?.isEnabled() ? ['search_poe2db', 'get_poe2db_page'] : [])].map((name) => ({ name, description: name, inputSchema: { type: 'object' } })),
    async call(name, args = {}) {
      await wait(280);
      if (name === 'search_poe2db' || name === 'get_poe2db_page') {
        try {
          if (!poe2db) throw new CopilotError('UNAVAILABLE', 'PoE2DB lookup is not available in this session.');
          return { ok: true, data: name === 'search_poe2db' ? poe2db.search(args.query, { lang: args.lang }) : await poe2db.getPage(args.name, { lang: args.lang, find: args.find, section: args.section }) };
        } catch (e) {
          return { ok: false, code: e.code || 'INVALID', error: e.message, details: e.details ?? null };
        }
      }
      if (PATCH_TOOLS.includes(name)) {
        // The real patch-notes service over the invented pages above.
        try {
          if (name === 'list_game_patches') return { ok: true, data: await kb.patches.list({ limit: args.limit, offset: args.offset }) };
          if (name === 'get_patch_notes') return { ok: true, data: await kb.patches.getNotes(args.version, { section: args.section, find: args.find, maxChars: args.max_chars, offset: args.offset }) };
          return { ok: true, data: await kb.patches.search(args.query, { versions: args.versions, perVersion: args.hits_per_patch }) };
        } catch (e) {
          return { ok: false, code: e.code || 'INVALID', error: e.message, details: e.details ?? null };
        }
      }
      const id = args.buildId || active;
      const b = builds.get(id);
      const ok = (data) => ({
        ok: true,
        data: { source: 'PoB2 · MOCK', as_of: new Date().toISOString(), ...data },
      });
      const fail = (error) => ({ ok: false, code: 'INVALID', error });
      if (name.endsWith('_note') || name === 'list_notes') {
        try {
          if (name === 'list_notes') return { ok: true, data: await noteStore.overview({ build: args.build }) };
          if (name === 'add_note') return { ok: true, data: await noteStore.add({ scope: args.scope, build: args.build, text: args.text, origin: 'copilot', conversationId: args.conversationId }) };
          const hit = await noteStore.find(args.id, { build: args.build });
          const where = { scope: hit.scope, build: hit.build?.id, id: args.id, origin: 'copilot' };
          return { ok: true, data: name === 'update_note' ? await noteStore.update({ ...where, text: args.text }) : await noteStore.remove(where) };
        } catch (e) {
          return { ok: false, code: e.code || 'INVALID', error: e.message, details: e.details ?? null };
        }
      }
      if (name === 'import_build') {
        // A Build Planner file or archive (D39) counts as an input here: the mock only needs something to import.
        const hasFiles = (Array.isArray(args.files) && args.files.length > 0) || !!args.zip_base64;
        if (!args.input?.trim() && !hasFiles) return fail('EMPTY');
        active = randomUUID();
        builds.set(active, {
          id: active,
          name: 'Stormweaver · Spark #' + (builds.size + 1),
          input: args.input,
          stats: initial,
          revisions: [
            { id: '1', name: 'Spark I', stats: initial },
            { id: '2', name: 'Spark II', stats: upgraded },
          ],
        });
        return ok({ id: active });
      }
      if (name === 'list_builds')
        return ok({ active, rows: [...builds.values()].map(({ id, name }) => ({ id, name })) });
      if (name === 'get_engine_status') return ok({ ...engineStatus(), source: 'copilot engine · MOCK' });
      if (name === 'list_build_classes') return ok({ classes: MOCK_CLASSES, tree_version: 'mock', pob_version: version });
      if (name === 'list_scenarios')
        return ok({
          enemies: [{ id: 'map', summary: 'Normal map monster (mock).' }, { id: 'pinnacle', summary: 'Pinnacle boss (mock).' }],
          conditions: [{ id: 'enemy_shocked', pob_config: { conditionEnemyShocked: true } }],
          saved: [],
          limits: { scenarios_per_matrix: 8, variants_per_matrix: 5, saved: 60 },
          source: 'copilot scenario store · MOCK',
        });
      if (name === 'create_build') {
        const cls = MOCK_CLASSES.find((c) => c.name === args.class);
        if (!cls) return { ok: false, code: 'INVALID_ARGS', error: `PoB2 has no class named '${args.class}'`, details: { reason: 'unknown-class', classes: MOCK_CLASSES } };
        if (args.ascendancy && !cls.ascendancies.includes(args.ascendancy)) return { ok: false, code: 'INVALID_ARGS', error: `'${args.ascendancy}' is not an ascendancy of ${cls.name}`, details: { reason: 'unknown-ascendancy', available: cls.ascendancies } };
        const level = Number(args.level) || 1;
        const made = randomUUID();
        const empty = { ...initial, dps: 0, ehp: 150, life: 60 + level * 12, es: 0, fire: 0, cold: 0, lightning: 0, chaos: 0 };
        const label = args.name || `${args.ascendancy || cls.name} ${level}`;
        builds.set(made, { id: made, name: label, input: '', stats: empty, revisions: [{ id: '1', name: 'new build', stats: empty }] });
        if (args.activate !== false) active = made;
        return ok({ id: made, build: { id: made, name: label, revision: 'r1' }, from_scratch: { class: cls.name, ascendancy: args.ascendancy || null, level, tree_version: 'mock', ...(args.name ? {} : { default_name: true }) }, empty: true });
      }
      if (!b) return fail('NO_BUILD');
      const revision = (key) => b.revisions.find((r) => r.id === key);
      switch (name) {
        case 'load_build':
          active = id;
          return ok({ id });
        case 'get_build_summary':
          return ok({
            stats: b.stats,
            caps: { fire: 75, cold: 75, lightning: 75, chaos: 75 },
            requirements: { str: 70, dex: 95, int: 178 },
            skills: ['Spark · Arcane Tempo / Pierce', 'Orb of Storms · Magnified Effect'],
            items: ['Wand · Storm Needle', 'Focus · Spirit Ward', 'Ring · Frost Coil'],
            ...(questState(b) ? { quest_rewards: questState(b) } : {}),
            warnings: ['lightning', ...questWarnings(b)],
          });
        case 'simulate_item':
          return args.item?.trim()
            ? ok({
                before: b.stats,
                after: upgraded,
                verdict: b.stats === upgraded ? 'same' : 'trade',
                warnings: ['cold'],
              })
            : fail('EMPTY');
        case 'apply_quest_rewards': {
          const q = questState(b);
          const none = { applicable: false, status: 'OK', mode: null, rewards: [], unmatched: [], unticked: 0, extra_nodes: [], hypotheses: [], primary: null, deltas: [], saved_build_changed: false, revision: null, previous_revision: null, warnings: [] };
          if (!q) return ok(none);
          const after = { ...b.stats, life: b.stats.life + MOCK_QUEST.life, spirit: b.stats.spirit + MOCK_QUEST.spirit, fire: b.stats.fire + MOCK_QUEST.fire };
          const row = (field, key) => ({ field, before: b.stats[key], after: after[key], abs: after[key] - b.stats[key], pct: Math.round(((after[key] - b.stats[key]) / b.stats[key]) * 1000) / 10, direction: 'better' });
          const data = {
            ...none,
            applicable: true,
            status: q.code,
            mode: q.mode,
            rewards: [
              { lines: ['+100 to maximum Life (MOCK)'], origin: 'default' },
              { lines: ['+100 to Spirit (MOCK)'], origin: 'default' },
              { lines: ['+10% to Fire Resistance (MOCK)'], origin: 'choice' },
            ],
            hypotheses: [
              { code: 'DEFAULTS_AS_OLD_POB', count: 2 },
              { code: 'TREE_WITHOUT_QUEST_NODES', tree_version: q.tree_version },
            ],
            primary: { field: 'CombinedDPS', before: b.stats.dps, after: b.stats.dps, abs: 0, pct: 0 },
            deltas: [row('Life', 'life'), row('Spirit', 'spirit'), row('FireResist', 'fire')],
          };
          if (args.save !== true) return ok({ ...data, quest_rewards: q, warnings: questWarnings(b) });
          const n = String(b.revisions.length + 1);
          const previous = b.revisions.length ? b.revisions[b.revisions.length - 1].id : null;
          b.stats = after;
          b.questFixed = true;
          b.revisions.push({ id: n, name: 'quest rewards', stats: after });
          return ok({ ...data, saved_build_changed: true, revision: n, previous_revision: previous });
        }
        case 'list_revisions':
          return ok({ rows: b.revisions.map(({ id, name }) => ({ id, name })) });
        case 'save_revision': {
          const n = String(b.revisions.length + 1);
          b.revisions.push({ id: n, name: 'Spark #' + n, stats: b.stats });
          return ok({ id: n });
        }
        case 'restore_revision':
          if (!revision(args.id)) return fail('REVISION');
          b.stats = revision(args.id).stats;
          return ok({ id });
        case 'compare_builds':
          return revision(args.a) && revision(args.b)
            ? ok({ before: revision(args.a).stats, after: revision(args.b).stats })
            : fail('REVISION');
        case 'export_build':
          return ok({ code: b.input, revision: revision(args.id) });
        case 'get_market_prices':
          return ok({
            source: 'Exchange · MOCK',
            lines: [
              'Divine Orb ≈ 120 Exalted Orbs',
              args.budget + ' Exalted Orbs ≈ ' + (args.budget / 120).toFixed(2) + ' Divine Orbs',
            ],
          });
        // Craft group (D19): the shape of the real answers, with fixed numbers. Every answer names the source of the weights.
        case 'get_craft_pool':
          return ok({
            item_class: 'Rings',
            item_level: 82,
            currency: 'Orb of Transmutation',
            eligible_modifiers: 31,
            total: 1,
            modifiers: [{ family: 'IncreasedLife', side: 'prefix', text: '+# to maximum Life', chance_pct: 5.108, chance_uniform_pct: 3.941, tiers_eligible: 8, best_tier_eligible: 1 }],
            ...MOCK_CRAFT_WEIGHTS,
          });
        case 'list_craft_materials':
          return ok({
            kind: 'currency',
            total: 1,
            materials: [
              {
                name: 'Orb of Transmutation',
                effect: 'Normal item becomes Magic with 1 random modifier.',
                chance_tools: { covered: true, action: 'transmute' },
                price: { price: 0.0005, unit: 'divine', price_exalted: 0.06, source: 'Exchange · MOCK', as_of: new Date().toISOString(), confidence: 'high' },
              },
            ],
            not_covered: ['Vaal Orb and corruption outcomes', 'Desecration (bones): which modifiers the reveal offers'],
          });
        case 'estimate_craft_step':
          return ok({
            item_class: 'Rings',
            item_level: 82,
            currency: 'Orb of Transmutation',
            target: { family: 'IncreasedLife', side: 'prefix', text: '+# to maximum Life' },
            chance_pct: 5.108,
            one_in: 19.6,
            chance_uniform_pct: 3.941,
            one_in_uniform: 25.4,
            attempt: { materials: [{ name: 'Orb of Transmutation', quantity: 1 }], cost: { divine: 0.0005, exalted: 0.06 } },
            repeat_until_hit: {
              supported: true,
              attempts: { mean: 19.58, median: 14, p90: 44 },
              attempts_uniform: { mean: 25.38, median: 18, p90: 58 },
              cost: { mean: { divine: 0.00979, exalted: 1.175 }, median: { divine: 0.007, exalted: 0.84 }, p90: { divine: 0.022, exalted: 2.64 } },
            },
            ...MOCK_CRAFT_WEIGHTS,
          });
        case 'create_progression_plan':
          return ok({ lines: ['planRes', 'planSkill'] });
        // The three answers below have the shape of the real tools (docs/copiloto/ferramentas-referencia.md).
        case 'list_skills':
          return ok({
            skill_set: { id: 1, title: 'Default' },
            main_skill: 'Spark',
            groups: [
              {
                index: 1,
                label: null,
                main: true,
                enabled: true,
                loaded: true,
                granted_by: null,
                gems: [
                  { gem_index: 1, name: 'Spark', support: false, level: 20, quality: 0, enabled: true },
                  { gem_index: 2, name: MOCK_GEM.name, support: true, level: 1, quality: 0, enabled: true, ...(unknownGems().length ? { unrecognized: true } : {}) },
                  { gem_index: 3, name: 'Pierce', support: true, level: 1, quality: 0, enabled: true },
                ],
                full_dps: { included: true, reason: 'imported' },
              },
              {
                index: 2,
                label: null,
                main: false,
                enabled: true,
                loaded: true,
                granted_by: 'Tree:38601',
                gems: [{ gem_index: 1, name: 'Sorcery Ward', support: false, level: 20, quality: 0, enabled: true }],
                full_dps: { included: false, reason: 'item' },
              },
              // A group of the build file PoB2 folded into group 2 when it calculated the build (D35 item e).
              {
                index: 'file:3',
                label: null,
                main: false,
                enabled: true,
                loaded: false,
                file_position: 3,
                not_loaded: { reason: 'MERGED', merged_into: 2 },
                granted_by: 'Tree:38601',
                gems: [{ gem_index: 1, name: 'Sorcery Ward', support: false, level: 1, quality: 0, enabled: true }],
                full_dps: null,
              },
            ],
            warnings: gemWarnings(),
          });
        case 'validate_build':
          return ok({
            valid: true,
            issues: [
              ...unknownGems().map((g) => ({
                severity: 'warning',
                code: 'UNRECOGNIZED_GEM',
                message: `'${g.name}' (skill group ${g.group}, gem ${g.gem_index}) is not a gem PoB2 ${version} knows: it counts for nothing.`,
                data: g,
              })),
              ...(questState(b) ? [{ severity: 'warning', code: 'QUEST_REWARDS_NOT_ALLOCATED', message: questWarnings(b)[0], data: questState(b) }] : []),
            ],
            ...(questState(b) ? { quest_rewards: questState(b) } : {}),
            warnings: [...gemWarnings(), ...questWarnings(b)],
          });
        case 'export_build_planner':
          if (pob.build_planner_export === false)
            return { ok: false, code: 'EXPORTER_UNAVAILABLE', error: `PoB2 ${version} has no Build Planner exporter (it exists from ${pob.build_planner_export_since}).` };
          return ok({
            format: 'build',
            unrecognized_gems: unknownGems(),
            warnings: [...gemWarnings(), ...(unknownGems().length ? ['UNRECOGNIZED_GEMS_NOT_EXPORTED: the gems PoB2 does not know were left out of the exported file.'] : [])],
          });
        case 'run_scenario_matrix':
        case 'get_scenario_matrix':
          if (name === 'get_scenario_matrix' && (args.list || !args.matrix)) {
            const m = mockMatrix(b);
            return ok({ matrices: [{ id: m.matrix, title: m.title, build: { id: b.id, name: b.name }, scenarios: m.scenarios.map((s) => s.name), variants: m.rows.map((r) => r.title), hypothetical: true, created_at: new Date().toISOString() }], count: 1 });
          }
          return ok(mockMatrix(b));
        default:
          return fail('UNAVAILABLE');
      }
    },
  };
  return {
    toolbox,
    notes: createPlayerNotesApi(noteStore),
    /** The part of the host's status() the screen reads about the PoB2: { engine: { pob, pob_change } }. */
    status: async () => ({ engine: engineStatus(), freshness: kb.freshness.state(), forum: kb.forum.status() }),
    /** The official forum as a source (D37), simulated: the status the screen reads and the "key changed" call. */
    forum: { status: () => kb.forum.status(), keyChanged: () => kb.forum.keyChanged() },
    /** The same three calls the host offers (app-host.cjs `freshness`), over the simulated network. */
    freshness: {
      state: () => kb.freshness.state(),
      check: () => kb.freshness.check({ manual: true }),
      dismissNotice: () => kb.freshness.dismissNotice(),
      onChange: (fn) => kb.freshness.onChange(fn),
    },
    async dismissPobVersionChange() {
      const seen = readSeen();
      if (!seen?.previous) return { dismissed: false };
      writeSeen({ version: seen.version, previous: null, changed_at: null });
      return { dismissed: true, from: seen.previous, to: seen.version };
    },
    shutdown() {
      kb.freshness.stop();
    },
  };
}
function createAgent({ toolbox, getConfig }) {
  const history = new Map(),
    pending = new Map(),
    runs = new Map();
  return {
    providers: () => ['claude-code', 'anthropic', 'openai-compatible'],
    testProvider: async () => {
      await wait(450);
      return { ok: true };
    },
    listConversations: () =>
      Array.from(history, ([id, turns]) => ({ id, title: turns[0].text.slice(0, 42), mode: turns[0].mode || 'chat' })).reverse(),
    getConversation: (id) => history.get(id) || [],
    deleteConversation: (id) => {
      history.delete(id);
    },
    confirm(id, yes) {
      pending.get(id)?.(yes);
    },
    cancel(id) {
      runs.get(id)?.();
    },
    async *send({ conversationId, text, context }) {
      const pt = getConfig().language === 'pt-BR';
      const turn = { text, events: [], at: new Date().toISOString(), mode: context?.mode || 'chat' };
      if (context.mode !== 'overlay')
        history.set(conversationId, [...(history.get(conversationId) || []), turn]);
      const emit = (e) => {
        turn.events.push(e);
        return e;
      };
      const id = randomUUID();
      let stopped = false;
      runs.set(conversationId, () => {
        stopped = true;
        pending.get(id)?.(false);
      });
      try {
        // "lembre que ..." / "remember that ...": the mock model writes a note, as the real one does with add_note
        // (no confirmation; the screen hears copilot:notes-changed). With "build" in the text it is a build note.
        const memo = context.mode !== 'overlay' && /^\s*(lembr\w*|anot\w*|remember|note)\b[\s:,]*(que|that)?\s*(.+)$/is.exec(text);
        if (memo) {
          const noteArgs = { scope: /\bbuild\b/i.test(text) ? 'build' : 'player', text: memo[3].trim() };
          yield emit({ type: 'tool_call', id, name: 'add_note', args: noteArgs });
          const started = Date.now();
          const r = await toolbox.call('add_note', { ...noteArgs, conversationId });
          if (stopped) return;
          const said = r.ok ? (pt ? 'Anotado: ' : 'Noted: ') + r.data.note.text : r.error;
          yield emit({
            type: 'tool_result',
            id,
            name: 'add_note',
            ok: r.ok,
            summary: said + ' · MOCK',
            info: r.ok ? { kind: 'text', text: said + ' · MOCK' } : { detail: String(r.error || '') },
            durationMs: Date.now() - started,
            ...(r.ok ? { data: r.data } : { code: r.code }),
          });
          yield emit({ type: 'text_delta', text: said });
          yield emit({ type: 'done', message: said });
          return;
        }
        // "... poe2db ...": the mock model reads a page, as the real one does with get_poe2db_page (only with the
        // switch on and a key saved). The page is the invented one of createMockPoe2db; the events have the real shape.
        if (context.mode !== 'overlay' && /poe2db/i.test(text) && toolbox.list().some((t) => t.name === 'get_poe2db_page')) {
          const pageArgs = { name: 'The Mock Warden', find: 'Resistance' };
          yield emit({ type: 'tool_call', id, name: 'get_poe2db_page', args: pageArgs });
          const started = Date.now();
          const r = await toolbox.call('get_poe2db_page', pageArgs);
          if (stopped) return;
          yield emit({
            type: 'tool_result',
            id,
            name: 'get_poe2db_page',
            ok: r.ok,
            summary: r.ok ? summarizeData(r.data) : `${r.code}: ${r.error}`,
            info: r.ok ? resultInfo(r.data) : { detail: String(r.error || '') },
            durationMs: Date.now() - started,
            ...(r.ok ? { data: r.data } : { code: r.code }),
          });
          const said = r.ok ? (pt ? 'MOCK · Página lida: ' : 'MOCK · Page read: ') + r.data.url : `${r.code} · MOCK`;
          yield emit({ type: 'text_delta', text: said });
          yield emit({ type: 'done', message: said });
          return;
        }
        const save = context.mode !== 'overlay' && /salvar|save/i.test(text);
        const name = save ? 'save_revision' : context.item ? 'simulate_item' : 'get_build_summary';
        const args = { buildId: context.buildId, ...(context.item ? { item: context.item } : {}) };
        if (save) {
          const decision = new Promise((resolve) => pending.set(id, resolve));
          yield emit({
            type: 'confirm_request',
            id,
            name,
            args,
            summary: pt ? 'Salvar revisão?' : 'Save revision?',
          });
          if (!(await decision)) {
            yield emit({ type: 'done', message: pt ? 'Cancelado' : 'Cancelled' });
            return;
          }
        }
        yield emit({ type: 'tool_call', id, name, args });
        const start = Date.now();
        const result = await toolbox.call(name, args);
        if (stopped) return;
        const d = result.data;
        const summary = result.ok
          ? save
            ? '#' + d.id
            : d.after
              ? 'DPS ' +
                d.before.dps +
                ' → ' +
                d.after.dps +
                ' · EHP ' +
                d.before.ehp +
                ' → ' +
                d.after.ehp
              : 'DPS ' + d.stats.dps + ' · EHP ' + d.stats.ehp
          : result.error;
        yield emit({
          type: 'tool_result',
          id,
          name,
          ok: result.ok,
          summary: summary + ' · MOCK',
          info: result.ok ? { kind: 'text', text: summary + ' · MOCK' } : { detail: String(result.error || '') },
          durationMs: Date.now() - start,
          ...(result.ok ? {} : { code: result.code }),
        });
        const message =
          summary +
          (save || !result.ok || d.verdict === 'same'
            ? ''
            : d.after
              ? pt
                ? ' · Confira a resistência a frio antes de trocar.'
                : ' · Check cold resistance before swapping.'
              : pt
                ? ' · Priorize resistência a raios.'
                : ' · Prioritize lightning resistance.');
        for (const word of message.split(' ')) {
          await wait(100);
          if (stopped) return;
          yield emit({ type: 'text_delta', text: word + ' ' });
        }
        yield emit({ type: 'done', message });
      } finally {
        pending.delete(id);
        runs.delete(conversationId);
      }
    },
  };
}
module.exports = { createAgent, createCopilot, createMockPoe2db };
