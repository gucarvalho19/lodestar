// Simulated window.exilado for the browser (`npm run ui:dev`). Everything here is invented: build names, classes,
// skills, items and numbers are not game data and must stay that way (CLAUDE.md, clean-room and GGG rules).
// It answers the same shapes as the real tools (see ./tool-types.ts) so screens built against it work in the app.
// Tools it does not know answer `ok: false` with code MOCK_UNSUPPORTED: add them here when a screen needs them.
import type { Args, Config, ErrorDetails, EventData, ForumStatus, Freshness, Note, NotesChange, PatchRef, Status, Turn } from '@ipc/copilot';
import type { PobManagedJob, PobManagedReply, PobManagedStatus } from '@ipc/pob-managed';
import type { AppConfig, ExiladoBridge, UpdateStatus } from '@ipc/types';
import type { BuildRole, BuildRow, BuildSummary, CalcStats, QuestRewardsState } from './tool-types';

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const now = () => new Date().toISOString();
const daysAgo = (d: number) => new Date(Date.now() - d * 86_400_000).toISOString();
const SOURCE = 'PoB2 · simulado';

interface MockBuild {
  row: Omit<BuildRow, 'active'>;
  summary: Omit<BuildSummary, 'build' | 'source' | 'as_of'>;
  stats: CalcStats['stats'];
}

const BUILDS: MockBuild[] = [
  {
    row: {
      id: 'mock-prisma',
      name: 'Prisma de Faíscas',
      class: 'Arcanista',
      ascendancy: 'Guardiã da Tormenta',
      level: 91,
      current_revision: 'r7',
      current_branch: 'main',
      branch_count: 3,
      revision_count: 7,
      created_at: daysAgo(12),
      updated_at: daysAgo(0.2),
    },
    summary: {
      class: 'Arcanista',
      ascendancy: 'Guardiã da Tormenta',
      level: 91,
      main_skill: 'Faísca Encadeada',
      skill_groups: [
        { index: 1, label: null, main: true, enabled: true, granted_by: null, skills: ['Faísca Encadeada'], supports: ['Eco Rápido', 'Perfuração', 'Foco Elemental', 'Cadência'], full_dps: { included: true, reason: 'imported' } },
        { index: 2, label: 'Auras', main: false, enabled: true, granted_by: null, skills: ['Aura de Condutância'], supports: ['Eficiência'] },
        { index: 3, label: null, main: false, enabled: true, granted_by: 'Cajado', skills: ['Orbe Estático'], supports: [] },
        { index: 4, label: 'Movimento', main: false, enabled: false, granted_by: null, skills: ['Passo Fantasma'], supports: ['Rapidez'] },
        { index: 'file:5', label: null, main: false, enabled: true, loaded: false, file_position: 5, not_loaded: { reason: 'MERGED', merged_into: 3 }, granted_by: 'Cajado', skills: ['Orbe Estático'], supports: [], full_dps: null },
      ],
      items: {
        'Weapon 1': { name: 'Agulha do Vendaval', base: 'Cajado de Quartzo', rarity: 'RARE', type: 'Staff' },
        'Body Armour': { name: 'Manto Sereno', base: 'Túnica de Seda', rarity: 'RARE', type: 'Body Armour' },
        Helmet: { name: 'Coroa Fria', base: 'Tiara Simples', rarity: 'RARE', type: 'Helmet' },
        Gloves: { name: 'Toque Partido', base: 'Luvas de Linho', rarity: 'MAGIC', type: 'Gloves' },
        Boots: { name: 'Passos de Vidro', base: 'Sapatilhas', rarity: 'RARE', type: 'Boots' },
        Amulet: { name: 'Elo Quieto', base: 'Pingente de Âmbar', rarity: 'UNIQUE', type: 'Amulet' },
        'Ring 1': { name: 'Aro Duplo', base: 'Anel de Ferro', rarity: 'RARE', type: 'Ring' },
      },
      empty_main_slots: ['Ring 2', 'Belt'],
      tree: {
        version: '0_4',
        points_used: 112,
        ascendancy_points_used: 8,
        keystones: ['Mente Dividida', 'Fluxo Constante'],
        ascendancy_nodes: ['Tempestade Contida', 'Cabo de Cobre'],
        notable_count: 24,
        jewel_sockets_allocated: 2,
      },
      notes_excerpt: null,
      warnings: ['RESIST_BELOW_CAP: lightning 68% (cap 75%, missing 7)'],
    },
    stats: {
      character_level: 91,
      offense: {
        primary: { field: 'CombinedDPS', value: 482_760.4, confidence: 'high' },
        combined_dps: 482_760.4,
        total_hit_dps: 451_200.1,
        uses_per_second: 6.82,
        crit_chance_pct: 41.3,
        crit_multiplier: 2.85,
      },
      defense: {
        life: 3_940,
        energy_shield: 2_210,
        armour: 1_180,
        evasion: 6_420,
        block_chance_pct: 18,
        ehp: 28_430,
        resists: { fire: 75, cold: 75, lightning: 68, chaos: 21 },
        worst_max_hit: { type: 'chaos', value: 5_820 },
      },
      resources: { mana: 1_480, spirit: 230, spirit_unreserved: 30 },
    },
  },
  {
    row: {
      id: 'mock-bastiao',
      name: 'Bastião de Brasa',
      class: 'Sentinela',
      ascendancy: 'Forjador',
      level: 84,
      current_revision: 'r3',
      current_branch: 'main',
      branch_count: 1,
      revision_count: 3,
      created_at: daysAgo(30),
      updated_at: daysAgo(4),
    },
    summary: {
      class: 'Sentinela',
      ascendancy: 'Forjador',
      level: 84,
      main_skill: 'Golpe de Bigorna',
      skill_groups: [
        { index: 1, label: null, main: true, enabled: true, granted_by: null, skills: ['Golpe de Bigorna'], supports: ['Peso Extra', 'Brasa Viva', 'Impacto'] },
        { index: 2, label: null, main: false, enabled: true, granted_by: null, skills: ['Grito de Muralha'], supports: ['Eco'] },
      ],
      items: {
        'Weapon 1': { name: 'Martelo Lento', base: 'Malho de Pedra', rarity: 'RARE', type: 'Two Hand Mace' },
        'Body Armour': { name: 'Couraça Morna', base: 'Placa Batida', rarity: 'RARE', type: 'Body Armour' },
        Helmet: { name: 'Elmo Opaco', base: 'Elmo de Ferro', rarity: 'MAGIC', type: 'Helmet' },
      },
      empty_main_slots: ['Gloves', 'Boots', 'Ring 1', 'Ring 2', 'Belt'],
      tree: {
        version: '0_4',
        points_used: 101,
        ascendancy_points_used: 6,
        keystones: ['Pele de Pedra'],
        ascendancy_nodes: ['Fole Interno'],
        notable_count: 19,
        jewel_sockets_allocated: 0,
      },
      notes_excerpt: null,
      warnings: ['ATTRIBUTE_REQUIREMENT_UNMET: str 146/155 (missing 9)'],
    },
    stats: {
      character_level: 84,
      offense: {
        primary: { field: 'TotalDPS', value: 126_904, confidence: 'medium' },
        combined_dps: 126_904,
        total_hit_dps: 126_904,
        uses_per_second: 1.94,
        crit_chance_pct: 12.5,
        crit_multiplier: 2,
      },
      defense: {
        life: 5_210,
        energy_shield: 0,
        armour: 21_400,
        evasion: 420,
        block_chance_pct: 31,
        ehp: 41_870,
        resists: { fire: 76, cold: 75, lightning: 75, chaos: -8 },
        worst_max_hit: { type: 'chaos', value: 4_690 },
      },
      resources: { mana: 620, spirit: 100, spirit_unreserved: 0 },
    },
  },
  {
    row: {
      id: 'mock-veu',
      name: 'Véu de Espinhos',
      class: 'Andarilha',
      ascendancy: null,
      level: 38,
      current_revision: 'r1',
      current_branch: 'main',
      branch_count: 1,
      revision_count: 1,
      created_at: daysAgo(2),
      updated_at: daysAgo(2),
    },
    summary: {
      class: 'Andarilha',
      ascendancy: null,
      level: 38,
      main_skill: 'Flecha de Espinho',
      skill_groups: [{ index: 1, label: null, main: true, enabled: true, granted_by: null, skills: ['Flecha de Espinho'], supports: ['Ramificar'] }],
      items: { 'Weapon 1': { name: 'Arco Curvo', base: 'Arco Curvo', rarity: 'NORMAL', type: 'Bow' } },
      empty_main_slots: ['Helmet', 'Gloves', 'Boots', 'Amulet', 'Ring 1', 'Ring 2', 'Belt'],
      tree: {
        version: '0_4',
        points_used: 41,
        ascendancy_points_used: 0,
        keystones: [],
        ascendancy_nodes: [],
        notable_count: 6,
        jewel_sockets_allocated: 0,
      },
      notes_excerpt: null,
      warnings: [],
    },
    stats: {
      character_level: 38,
      offense: {
        primary: { field: 'TotalDPS', value: 3_214.6, confidence: 'low', unresolved: true },
        combined_dps: 3_214.6,
        total_hit_dps: 3_214.6,
        uses_per_second: 2.4,
        crit_chance_pct: 9.1,
        crit_multiplier: 2,
      },
      defense: {
        life: 820,
        energy_shield: 0,
        armour: 140,
        evasion: 1_390,
        block_chance_pct: 0,
        ehp: 2_310,
        resists: { fire: 12, cold: 30, lightning: 5, chaos: 0 },
        worst_max_hit: { type: 'lightning', value: 905 },
      },
      resources: { mana: 310, spirit: 0, spirit_unreserved: 0 },
    },
  },
];

type Listener<T> = (payload: T) => void;

/**
 * Simulated answers of one area. Each features/<area>/mock.ts registers its own tools here (imported from that area's
 * routes.tsx or panel), so no area edits this file for a tool. A handler returns the tool's `data`, or throws
 * `{ code, error }` for a failure. `ctx.build` is the build the call resolved to (null when the tool takes none).
 */
export interface MockToolContext {
  build: { id: string; name: string; revision: string } | null;
}
export type MockTool = (args: Args, ctx: MockToolContext) => object | Promise<object>;
const mockTools = new Map<string, MockTool>();
export function registerMockTools(tools: Record<string, MockTool>) {
  for (const [name, fn] of Object.entries(tools)) mockTools.set(name, fn);
}

// The campaign tracker's simulated bridge lives with the feature (features/campaign/mock.ts) and registers itself here.
type MockCampaign = NonNullable<ExiladoBridge['campaign']>;
let campaignFactory: (() => MockCampaign) | null = null;
let campaignMock: MockCampaign | undefined;
export function registerMockCampaign(factory: () => MockCampaign) {
  campaignFactory = factory;
}

export function createMockBridge(): ExiladoBridge {
  // `?firstrun` in the address: a fresh install (no provider, no PoB2 folder, no build), kept apart from the normal
  // simulated data. The list starts empty and an import brings one of the invented builds into it.
  const firstRun = new URLSearchParams(location.search).has('firstrun');
  const listed = new Set(firstRun ? [] : BUILDS.map((b) => b.row.id));
  // What each build is to the player (D40): one build per role, in memory only.
  const roles = new Map<string, BuildRole>();
  const giveRole = (id: string, role: BuildRole | null) => {
    let takenFrom: { id: string; name: string } | null = null;
    if (role)
      for (const [other, r] of roles)
        if (r === role && other !== id) {
          roles.delete(other);
          takenFrom = { id: other, name: BUILDS.find((b) => b.row.id === other)?.row.name ?? other };
        }
    if (role) roles.set(id, role);
    else roles.delete(id);
    return takenFrom;
  };
  let active = BUILDS[0]!.row.id;
  const find = (ref: unknown) => BUILDS.find((b) => b.row.id === (ref || active) || b.row.name === ref);
  // Campaign quest rewards (docs/decisoes.md D36): the second build is "from before PoB2 0.27.0" until the player
  // applies the fix; kept in memory only. Its numbers above are the ones with the rewards; without them it shows less.
  const QUEST_BUILD = 'mock-bastiao';
  const QUEST_DELTA = { life: 150, spirit: 40, fire: 10 };
  let questFixed = false;
  const questState = (id: string): QuestRewardsState | null =>
    id === QUEST_BUILD && !questFixed ? { code: 'QUEST_REWARDS_NOT_ALLOCATED', evidence: 'old_tree', mode: 'custom_mods', rewards: 3, tree_version: '0_4', legacy_inputs: 0, legacy: true, pob_version: status().pob?.version ?? null } : null;
  const questFields = (id: string, warnings: string[] = []) => {
    const q = questState(id);
    return q ? { quest_rewards: q, warnings: ['QUEST_REWARDS_NOT_ALLOCATED: simulated build from before PoB2 0.27.0.', ...warnings] } : { warnings };
  };
  const withoutQuest = (s: CalcStats['stats']): CalcStats['stats'] => ({
    ...s,
    defense: { ...s.defense, life: (s.defense.life ?? 0) - QUEST_DELTA.life, resists: { ...s.defense.resists, fire: (s.defense.resists.fire ?? 0) - QUEST_DELTA.fire } },
    resources: { ...s.resources, spirit: (s.resources.spirit ?? 0) - QUEST_DELTA.spirit },
  });
  const eventListeners = new Set<Listener<{ conversationId: string; event: EventData }>>();
  const noteListeners = new Set<Listener<NotesChange>>();
  const updateListeners = new Set<Listener<UpdateStatus>>();

  const store = {
    get<T>(key: string, fallback: T): T {
      try {
        const raw = localStorage.getItem(`lodestar-mock:${key}`);
        return raw ? (JSON.parse(raw) as T) : fallback;
      } catch {
        return fallback;
      }
    },
    set(key: string, value: unknown) {
      localStorage.setItem(`lodestar-mock:${key}`, JSON.stringify(value));
    },
  };

  const cfgKey = firstRun ? 'copilot-firstrun' : 'copilot';
  const config = (): Config =>
    store.get<Config>(cfgKey, {
      enabled: !firstRun,
      wiki: true,
      repoe: true,
      freshness: true,
      poe2db: false,
      forum: true,
      provider: firstRun ? '' : 'claude-code',
      model: firstRun ? '' : 'sonnet',
      url: '',
      pobPath: firstRun ? '' : 'C:\\PoB2 (simulado)',
      language: 'pt-BR',
    });
  // Managed PoB2 copy (ipc/pob-managed.ts): a download that takes a few seconds; nothing is fetched or written.
  const MANAGED_LATEST = '0.27.0';
  const managedKey = firstRun ? 'pob-managed-firstrun' : 'pob-managed';
  type ManagedSaved = Pick<PobManagedStatus, 'source' | 'autoUpdate' | 'customDir' | 'current' | 'previous' | 'latest' | 'held'>;
  const managedListeners = new Set<Listener<PobManagedStatus>>();
  let managedJob: PobManagedJob | null = null;
  let managedTimer: ReturnType<typeof setInterval> | undefined;
  const managedSaved = () => store.get<ManagedSaved>(managedKey, { source: 'folder', autoUpdate: true, customDir: false, current: null, previous: null, latest: null, held: null });
  const managedStatus = (): PobManagedStatus => {
    const m = managedSaved();
    return {
      ...m,
      baseDir: m.customDir ? 'D:\\Jogos\\lodestar-pob2' : 'C:\\Users\\simulado\\AppData\\Roaming\\lodestar\\pob2',
      updateAvailable: !!m.latest && m.current?.version !== m.latest.version,
      rejected: null,
      pending: null,
      job: managedJob,
      lastError: null,
      checkError: null,
    };
  };
  const managedReply = (patch: Partial<ManagedSaved> = {}): PobManagedReply => {
    store.set(managedKey, { ...managedSaved(), ...patch });
    const next = managedStatus();
    managedListeners.forEach((cb) => cb(next));
    return { ok: true, status: next };
  };
  const managedInstall = () => {
    if (managedJob) return;
    const total = 1318;
    managedJob = { phase: 'downloading', version: MANAGED_LATEST, filesDone: 0, filesTotal: total, bytes: 0, reused: 0, startedAt: Date.now(), auto: false };
    managedTimer = setInterval(() => {
      const job = managedJob;
      if (!job) return;
      if (job.phase === 'downloading' && job.filesDone < total) {
        const filesDone = Math.min(total, job.filesDone + 97);
        managedJob = { ...job, filesDone, bytes: Math.round((filesDone / total) * 80_893_569) };
      } else if (job.phase === 'downloading') managedJob = { ...job, phase: 'verifying' };
      else if (job.phase === 'verifying') managedJob = { ...job, phase: 'testing' };
      else {
        clearInterval(managedTimer);
        managedJob = null;
        const m = managedSaved();
        const base = managedStatus().baseDir;
        managedReply({
          current: { version: MANAGED_LATEST, path: `${base}\\${MANAGED_LATEST}`, installedAt: Date.now(), bytes: 80_893_569, files: total },
          previous: m.current && m.current.version !== MANAGED_LATEST ? { version: m.current.version } : m.previous,
          latest: { version: MANAGED_LATEST, checkedAt: Date.now() },
          held: null,
        });
        return;
      }
      managedReply();
    }, 250);
  };
  /** Saved secrets, by owner ('anthropic', 'openai-compatible', 'poe2db', 'jev'). Only whether one exists ever leaves here. */
  const secrets = () => store.get<Record<string, boolean>>(`${cfgKey}-secrets`, {});
  const setSecret = (owner: string, value: string | null) => store.set(`${cfgKey}-secrets`, { ...secrets(), [owner]: !!value });
  const jevCfg = () => store.get<{ switch: boolean; route: 'typesafe' | 'vercel' }>(`${cfgKey}-jev`, { switch: false, route: 'typesafe' });
  const month = new Date().toISOString().slice(0, 7);
  const readiness = (c: Config) => [
    { id: 'claude-code', ready: true },
    secrets().anthropic ? { id: 'anthropic', ready: true } : { id: 'anthropic', ready: false, reasonCode: 'NO_API_KEY' },
    !c.url
      ? { id: 'openai-compatible', ready: false, reasonCode: 'NO_BASE_URL' }
      : secrets()['openai-compatible']
        ? { id: 'openai-compatible', ready: true }
        : { id: 'openai-compatible', ready: false, reasonCode: 'NO_API_KEY' },
  ];

  // Knowledge base (D34): invented versions and dates, the same fields as the app. A newer PoB2 is "published" and one
  // "patch" came out after the simulated PoB2; the notice shows until dismissed. Nothing is asked to any site.
  const day = (ago: number) => new Date(Date.now() - ago * 86_400_000).toISOString();
  const patch = (version: string, ago: number) => ({ version, release_date: day(ago).slice(0, 10), url: `https://www.poe2wiki.net/wiki/Version_${version}`, source: 'wiki' as const });
  // Official forum through Firecrawl (D37): on by default, reads only with a saved key (the PoE2DB key field). Invented
  // counts and one invented hotfix that only the "forum" has; nothing is asked to Firecrawl or to the site.
  const forumStatus = (c: Config): ForumStatus => {
    const sw = c.forum !== false;
    const key = !!secrets().poe2db;
    const on = sw && key;
    return {
      enabled: on,
      switch: sw,
      key,
      reason: !sw ? 'OFF' : key ? null : 'NO_KEY',
      usage: { day: new Date().toISOString().slice(0, 10), day_credits: on ? 2 : 0, daily_cap: 12, month, month_credits: on ? 9 : 0, month_pages: on ? 9 : 0, session_credits: on ? 2 : 0 },
      last_error: null,
      blocked_until: null,
      blocked_reason: null,
      checked_at: on ? day(0.1) : null,
      posts: on ? 4 : 0,
      notes_saved: on ? 2 : 0,
      list_interval_hours: 6,
    };
  };
  const forumPatch = (version: string, ago: number, id: number) => ({ version, kind: 'hotfix' as const, release_date: day(ago).slice(0, 10), url: `https://pathofexile2.com/community/post/${id}`, source: 'forum' as const });
  const freshnessListeners = new Set<(p: Record<string, never>) => void>();
  const freshness = (c: Config): Freshness => {
    const kb = store.get<{ checked: string | null; seenGame: string; seenPob: string }>('freshness', { checked: day(0.1), seenGame: '9.1.0b', seenPob: '' });
    const on = c.freshness !== false;
    const active = c.enabled && !!c.provider;
    const fo = forumStatus(c);
    const patches: PatchRef[] = [...(fo.enabled ? [forumPatch('9.1.0c hotfix', 1, 901)] : []), patch('9.1.0c', 2), patch('9.1.0b', 5), patch('9.1.0', 12)];
    const newest = fo.enabled ? '9.1.0c hotfix' : '9.1.0c';
    const pobUrl = 'https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/releases/tag/v9.9.0';
    const source = { stale: false, checked_at: kb.checked, error: null, reason: null };
    const local = c.pobPath ? { version: '0.26.0', date: day(4).slice(0, 10) } : null;
    return {
      enabled: on,
      active,
      checking: false,
      checked_at: kb.checked,
      next_check_at: on && active ? new Date(Date.now() + 6 * 3600_000).toISOString() : null,
      interval_hours: 6,
      game: {
        ...source,
        status: c.wiki || fo.enabled ? 'current' : 'off',
        reason: c.wiki || fo.enabled ? null : 'SOURCE_OFF',
        latest: patches[0]!,
        patches_known: patches.length,
        notes_saved: 3,
        source: 'Path of Exile 2 Wiki (simulado)',
        license: 'CC BY-NC-SA 3.0',
        forum: { enabled: fo.enabled, switch: fo.switch, key: fo.key, reason: fo.reason, blocked_until: null, blocked_reason: null, checked_at: fo.checked_at, posts: fo.posts, notes_saved: fo.notes_saved, usage: fo.usage },
      },
      pob: {
        ...source,
        status: local ? 'behind' : 'unknown',
        reason: local ? null : 'NO_POB',
        local,
        latest: { version: '9.9.0', date: day(1).slice(0, 10), url: pobUrl },
        changes: local ? [{ version: '9.9.0', date: day(1).slice(0, 10), lines: ['--- New to Path of Building ---', '* MOCK: invented support for the 9.1.0c changes', '* MOCK: invented fix'], total_lines: 3 }] : [],
        source: 'Path of Building 2 (simulado)',
      },
      repoe: c.repoe === false ? { ...source, status: 'off', reason: 'SOURCE_OFF', checked_at: null, local: null, latest: null } : { ...source, status: 'current', local: { versions: ['9.1.0'], tables: 1 }, latest: { version: '9.1.0' } },
      patches_after_pob: local ? { basis: { pob_version: local.version, pob_date: local.date }, patches: [{ ...patches[0]!, relation: 'after' }] } : null,
      recent_patches: patches.map((p, i) => ({ ...p, relation: !local ? 'unknown' : i === 0 ? 'after' : 'before' })),
      announcements: { enabled: true, items: [{ id: '1', title: 'MOCK announcement about 9.1.0c', url: 'https://store.steampowered.com/news/app/0/view/1', date: day(2) }], fetched_at: kb.checked, error: null, source: 'Steam (simulado)' },
      notice:
        kb.seenGame !== newest || (local && kb.seenPob !== '9.9.0')
          ? { patches: kb.seenGame !== newest ? [patches[0]!] : [], pob: local && kb.seenPob !== '9.9.0' ? { local: local.version, latest: '9.9.0', date: day(1).slice(0, 10), url: pobUrl } : null }
          : null,
    };
  };

  /** The managed copy when it is the origin in use. */
  const managedPob = () => {
    const m = managedSaved();
    return m.source === 'managed' ? m.current : null;
  };
  const status = (): Status => {
    const c = config();
    const s = secrets();
    const jev = jevCfg();
    return {
      config: c,
      effort: { value: store.get('effort', ''), options: ['', 'low', 'medium', 'high', 'xhigh', 'max'] },
      pob: managedPob()
        ? {
            path: managedPob()!.path,
            version: managedPob()!.version,
            tested: managedPob()!.version === '0.26.0' ? 'yes' : 'newer',
            tested_latest: '0.26.0',
            build_planner_export: true,
            build_planner_export_since: '0.21.0',
          }
        : c.pobPath
          ? {
              path: c.pobPath,
              version: '0.26.0',
              tested: 'yes',
              tested_latest: '0.26.0',
              build_planner_export: true,
              build_planner_export_since: '0.21.0',
            }
          : null,
      pobChange: null,
      freshness: freshness(c),
      keys: ['anthropic', 'openai-compatible'].filter((p) => s[p]),
      models: { 'claude-code': 'sonnet', anthropic: 'claude-sonnet-simulado', 'openai-compatible': '' },
      providers: readiness(c),
      forum: forumStatus(c),
      poe2db: {
        enabled: !!c.poe2db && !!s.poe2db,
        key: !!s.poe2db,
        reason: !c.poe2db ? 'OFF' : s.poe2db ? null : 'NO_KEY',
        usage: { session_credits: 1, month, month_credits: 7, month_pages: 7 },
        last_error: null,
        blocked_until: null,
      },
      jev: {
        enabled: jev.switch && !!s.jev,
        switch: jev.switch,
        key: !!s.jev,
        reason: !jev.switch ? 'OFF' : s.jev ? null : 'NO_KEY',
        route: jev.route,
        model: jev.route === 'vercel' ? 'typesafe/jev (simulado)' : 'jev (simulado)',
        usage: { requests: 12, input_tokens: 18_420, failures: 0 },
        last: null,
      },
      mock: true,
      error: '',
      tools: ['list_builds', 'load_build', 'get_build_summary', 'calc_stats', 'get_engine_status', 'apply_quest_rewards', 'set_build_role', 'list_build_stages'],
    };
  };

  const ok = (data: object) => ({ ok: true as const, data: { source: SOURCE, as_of: now(), ...data } });
  const fail = (code: string, error: string, details?: ErrorDetails) => ({ ok: false as const, code, error, ...(details ? { details } : {}) });

  async function call(name: string, args: Args) {
    await wait(220 + Math.random() * 260);
    if (name === 'list_builds') {
      const rows = BUILDS.filter((b) => listed.has(b.row.id)).map((b) => ({ ...b.row, ...(roles.has(b.row.id) ? { role: roles.get(b.row.id) } : {}), active: b.row.id === active }));
      return ok({ builds: rows, active: rows.some((b) => b.active) ? active : null });
    }
    if (name === 'set_build_role') {
      const b = find(args.build);
      if (!b || !listed.has(b.row.id)) return fail('NOT_FOUND', 'Build not found.');
      if (!['reference', 'character', 'none'].includes(String(args.role))) return fail('INVALID_ARGS', 'role must be one of reference, character or none.', { reason: 'unknown-role' });
      const role = args.role === 'none' ? null : (args.role as BuildRole);
      const previous = roles.get(b.row.id) ?? null;
      const takenFrom = giveRole(b.row.id, role);
      return ok({ build: { id: b.row.id, name: b.row.name }, role, previous_role: previous, role_taken_from: takenFrom });
    }
    if (name === 'list_build_stages') {
      // The simulated builds have no stages: the comparison is with the whole reference build.
      const b = find(args.build);
      if (!b) return fail('NOT_FOUND', 'Build not found.');
      return ok({ build: { id: b.row.id, name: b.row.name, revision: b.row.current_revision }, planner: null, stages: [] });
    }
    if (name === 'get_engine_status')
      return ok({ pob: status().pob, pob_error: null, pob_change: null, build_source: 'mock', build_count: BUILDS.length });
    const extra = mockTools.get(name);
    if (extra) {
      const hit = find(args.build);
      try {
        const out = await extra(args, { build: hit ? { id: hit.row.id, name: hit.row.name, revision: hit.row.current_revision } : null });
        if (name !== 'import_build') return ok(out);
        // The simulated import "brings" one of the invented builds: the role decides which, so a first use can be
        // walked to the comparison. An update keeps the character it names.
        const res = out as { build: { id: string; name: string; revision: string }; import_outcome?: string };
        const role = args.role === 'reference' || args.role === 'character' ? (args.role as BuildRole) : null;
        const target = (args.update ? find(args.update) : undefined) ?? BUILDS.find((b) => b.row.id === (role === 'reference' ? 'mock-bastiao' : role === 'character' ? 'mock-prisma' : res.build.id));
        if (!target) return ok(out);
        listed.add(target.row.id);
        active = target.row.id;
        const takenFrom = role ? giveRole(target.row.id, role) : null;
        const build = { id: target.row.id, name: target.row.name, revision: target.row.current_revision };
        if (args.update) return ok({ ...out, build, import_outcome: 'unchanged', updated: { revision: target.row.current_revision, previous_revision: null, branch: 'main' } });
        return ok({ ...out, build, ...(role ? { role, role_taken_from: takenFrom } : {}) });
      } catch (err) {
        const e = err as { code?: string; error?: string; details?: ErrorDetails };
        return fail(e?.code || 'MOCK_ERROR', e?.error || String(err), e?.details);
      }
    }
    const b = find(args.build);
    if (!b) return args.build ? fail('NOT_FOUND', 'Build not found.') : fail('NO_BUILD_LOADED', 'No active build.');
    const ref = { id: b.row.id, name: b.row.name, revision: b.row.current_revision };
    switch (name) {
      case 'load_build':
        active = b.row.id;
        return ok({ build: ref, summary: { class: b.row.class, level: b.row.level } });
      case 'get_build_summary':
        return ok({ build: ref, ...b.summary, ...questFields(b.row.id, b.summary.warnings) });
      case 'calc_stats':
        return ok({ build: ref, main_skill: b.summary.main_skill, stats: questState(b.row.id) ? withoutQuest(b.stats) : b.stats, ...questFields(b.row.id, b.summary.warnings) });
      case 'apply_quest_rewards': {
        // Same fields as the real tool (tools/build-tools.cjs): measured before/after, a new revision only with save.
        const q = questState(b.row.id);
        if (!q) return ok({ build: ref, applicable: false, status: 'OK', mode: null, rewards: [], unmatched: [], unticked: 0, extra_nodes: [], hypotheses: [], primary: null, deltas: [], saved_build_changed: false, revision: null, previous_revision: null, warnings: [] });
        const before = withoutQuest(b.stats);
        const row = (field: string, from: number, to: number) => ({ field, before: from, after: to, abs: to - from, pct: from ? Math.round(((to - from) / from) * 1000) / 10 : null, direction: 'better' });
        const data = {
          applicable: true,
          status: q.code,
          mode: q.mode,
          rewards: [
            { lines: ['+150 de vida máxima (simulado)'], origin: 'default' },
            { lines: ['+40 de espírito (simulado)'], origin: 'default' },
            { lines: ['+10% de resistência a fogo (simulado)'], origin: 'default' },
          ],
          unmatched: [],
          unticked: 0,
          extra_nodes: [],
          hypotheses: [
            { code: 'DEFAULTS_AS_OLD_POB', count: 3 },
            { code: 'TREE_WITHOUT_QUEST_NODES', tree_version: q.tree_version },
          ],
          primary: { field: b.stats.offense.primary.field, before: b.stats.offense.primary.value, after: b.stats.offense.primary.value, abs: 0, pct: 0 },
          deltas: [
            row('Life', before.defense.life ?? 0, b.stats.defense.life ?? 0),
            row('Spirit', before.resources.spirit ?? 0, b.stats.resources.spirit ?? 0),
            row('FireResist', before.defense.resists.fire ?? 0, b.stats.defense.resists.fire ?? 0),
          ],
        };
        if (args.save !== true) return ok({ build: ref, ...data, saved_build_changed: false, revision: null, previous_revision: null, ...questFields(b.row.id) });
        const previous = b.row.current_revision;
        questFixed = true;
        b.row.revision_count += 1;
        b.row.current_revision = `r${b.row.revision_count}`;
        b.row.updated_at = now();
        return ok({ build: { ...ref, revision: b.row.current_revision }, ...data, saved_build_changed: true, revision: b.row.current_revision, previous_revision: previous, warnings: [] });
      }
      default:
        return fail('MOCK_UNSUPPORTED', `The simulated bridge has no answer for ${name}.`);
    }
  }

  // ---- Simulated agent (features/agent owns this block: send, list, get, delete, confirm, cancel) ----
  // A scripted turn streamed like the real agent (docs/copiloto/integracao-ui.md §4): start, text, tool calls with
  // `info`, a lab view, a confirmation, an error. Which script runs depends on words in the message.
  interface MockConversation {
    id: string;
    title: string;
    mode: 'chat';
    createdAt: string;
    updatedAt: string;
    turns: Turn[];
  }
  const conversations = (): MockConversation[] => store.get<MockConversation[]>('conversations', []);
  const saveConversation = (conv: MockConversation) =>
    store.set('conversations', [conv, ...conversations().filter((c) => c.id !== conv.id)]);
  const confirmations = new Map<string, (yes: boolean) => void>();
  const cancelled = new Set<string>();

  async function send(conversationId: string, text: string) {
    const events: EventData[] = [];
    const emit = (event: EventData) => {
      events.push(event);
      eventListeners.forEach((cb) => cb({ conversationId, event }));
    };
    const stop = () => cancelled.has(conversationId);
    const say = async (reply: string) => {
      for (const word of reply.split(/(?<= )/)) {
        if (stop()) return;
        await wait(28);
        emit({ type: 'text_delta', text: word });
      }
    };
    let n = 0;
    const tool = async (name: string, args: Args, ms: number, result: Partial<Extract<EventData, { type: 'tool_result' }>>) => {
      if (stop()) return;
      const id = `tc_mock_${Date.now().toString(36)}_${n++}`;
      emit({ type: 'tool_call', id, name, args });
      await wait(ms);
      if (stop()) return;
      emit({ type: 'tool_result', id, name, ok: true, summary: '', durationMs: ms, ...result });
    };
    const b = find(active)!;
    const lower = text.toLowerCase();
    const cfg = config();
    const prior = conversations().find((c) => c.id === conversationId);
    const turn: Turn = { text, at: now(), events };
    const conv: MockConversation = prior ?? { id: conversationId, title: text.slice(0, 60), mode: 'chat', createdAt: now(), updatedAt: now(), turns: [] };
    conv.turns = [...conv.turns, turn];
    cancelled.delete(conversationId);

    emit({
      type: 'start',
      provider: cfg.provider || 'mock',
      model: cfg.model || 'simulado',
      notes: { player: notes.filter((x) => x.scope === 'player').length, build: notes.filter((x) => x.scope === 'build' && x.build_id === active).length, build_id: active },
    });
    await wait(350);
    if (/erro|error|falh/.test(lower)) {
      await say('Vou consultar o provedor… ');
      emit({ type: 'error', code: 'PROVIDER_ERROR', message: 'O provedor de IA não aceitou o modelo escolhido.', details: { reason: 'MODEL_UNAVAILABLE', detail: 'model "simulado-x" not found (simulado)' } });
    } else if (/salv|save|guard|revis/.test(lower)) {
      await say('Para guardar, preciso da sua confirmação.\n\n');
      if (!stop()) {
        const id = `tc_mock_${Date.now().toString(36)}_save`;
        const args = { label: 'Antes do experimento', build: b.row.id };
        emit({ type: 'tool_call', id, name: 'save_revision', args });
        await wait(150);
        emit({ type: 'confirm_request', id, name: 'save_revision', args, summary: `Salvar a revisão atual de ${b.row.name} como "Antes do experimento".` });
        const yes = await new Promise<boolean>((resolve) => confirmations.set(id, resolve));
        confirmations.delete(id);
        if (yes) {
          emit({ type: 'tool_result', id, name: 'save_revision', ok: true, summary: '', durationMs: 640, info: { kind: 'fields', keys: ['build', 'revision', 'label'], source: SOURCE, as_of: now() } });
          await say('Revisão salva como **r8**. Ela aparece em Revisões.');
        } else {
          emit({ type: 'tool_result', id, name: 'save_revision', ok: false, code: 'DENIED_BY_USER', summary: 'recusado pelo jogador', durationMs: 0, info: { detail: '' } });
          await say('Certo, não salvei nada.');
        }
      }
    } else if (/experiment|ideias|ideas|teste|test/.test(lower)) {
      await say('Vou medir quatro ideias isoladas sobre a mesma revisão, uma delas fora do comum.\n\n');
      await tool('get_build_summary', {}, 300, { info: { kind: 'fields', keys: ['build', 'class', 'main_skill', 'skill_groups'], source: SOURCE, as_of: now() } });
      await tool('optimize_supports', { group: 1, top: 4 }, 900, { info: { kind: 'fields', keys: ['current_supports', 'ranking', 'combos'], source: SOURCE, as_of: now() } });
      await tool(
        'run_experiment',
        { title: 'Dano sem perder defesa', objective: 'balanced', candidates: [{ title: 'Crítico' }, { title: 'Conversão' }, { title: 'Ignição' }, { title: 'Eco duplo (exótico)' }] },
        4200,
        { data: { experiment: 'exp-mock-1', status: 'done', progress: { done: 4, total: 4 } }, info: { kind: 'fields', keys: ['experiment', 'status', 'candidates', 'finalists'], source: SOURCE, as_of: now(), view: { type: 'experiment', experiment: 'exp-mock-1', build: b.row.id } } },
      );
      await say('Os quatro candidatos foram medidos. **Dois** passaram nas restrições; o quadro acima mostra os números do PoB2 (simulado). Quer que eu guarde o melhor como branch?');
    } else if (/compar|diff|mudou|changed/.test(lower)) {
      await tool('list_revisions', { build: b.row.id }, 280, { info: { kind: 'list', count: 7, source: SOURCE, as_of: now() } });
      await tool('diff_build_revisions', { a: 'r6', b: 'r7' }, 700, { info: { kind: 'fields', keys: ['a', 'b', 'changes', 'stats'], source: SOURCE, as_of: now(), view: { type: 'comparison', build: b.row.id, a: 'r6', b: 'r7' } } });
      await say('Entre **r6** e **r7** mudaram dois suportes da skill principal. A comparação acima tem os números do PoB2.');
    } else {
      await say('Vou olhar a build e calcular. ');
      await tool('get_build_summary', {}, 320, { info: { kind: 'fields', keys: ['build', 'class', 'level', 'main_skill', 'skill_groups'], source: SOURCE, as_of: now() } });
      await tool('calc_stats', {}, 520, { info: { kind: 'fields', keys: ['build', 'main_skill', 'stats'], source: SOURCE, as_of: now() } });
      await tool('search_wiki', { query: 'Faísca Encadeada' }, 610, { info: { kind: 'list', count: 3, source: 'poe2wiki.net (simulado)', as_of: now(), url: 'https://www.poe2wiki.net/wiki/Path_of_Exile_2_Wiki' } });
      await say(
        `\n\nResumo de **${b.row.name}** (números do PoB2, simulado):\n\n| Métrica | Valor |\n|---|---:|\n| DPS | ${b.stats.offense.primary?.value?.toLocaleString('pt-BR') ?? '—'} |\n| Vida | ${b.stats.defense.life?.toLocaleString('pt-BR') ?? '—'} |\n| EHP | ${b.stats.defense.ehp?.toLocaleString('pt-BR') ?? '—'} |\n\n- A maior perda de dano está na \`Cadência\` do grupo 1.\n- Fonte da mecânica: https://www.poe2wiki.net/wiki/Path_of_Exile_2_Wiki\n\nResposta simulada: no app, o agente chama as ferramentas do Build Lab.`,
      );
    }
    if (stop()) emit({ type: 'error', code: 'CANCELLED', message: 'Cancelado.', details: {} });
    else if (!events.some((e) => e.type === 'error'))
      emit({ type: 'done', message: events.filter((e) => e.type === 'text_delta').map((e) => (e as { text: string }).text).join('') });
    cancelled.delete(conversationId);
    conv.updatedAt = now();
    saveConversation(conv);
  }

  // Notes with the backend's rules (docs/copiloto/integracao-ui.md §2.2): limits, duplicates, errors, change events.
  // The seed texts are invented. 'mock-antiga' is a build that no longer exists (an orphan).
  const LIMITS = { note_chars: 280, scope_notes: 20, scope_chars: 2000 };
  const seed = (text: string, origin: Note['origin'], scope: Note['scope'], days: number, build_id?: string): Note => ({
    id: `n_${Math.random().toString(16).slice(2, 12).padEnd(10, '0')}`,
    text,
    origin,
    created_at: daysAgo(days),
    updated_at: daysAgo(days),
    scope,
    ...(build_id ? { build_id } : {}),
  });
  const notes: Note[] = store.get<Note[] | null>('notes', null) ?? [
    seed('Jogo sem trade: não sugerir comprar itens.', 'player', 'player', 9),
    seed('Prefere respostas curtas, com o número e a fonte.', 'copilot', 'player', 3),
    seed('Objetivo: fechar raio em 75% sem perder mais de 5% do dano principal.', 'copilot', 'build', 1, 'mock-prisma'),
    seed('Manter o Orbe Estático no cajado.', 'player', 'build', 0.3, 'mock-prisma'),
    seed('Build antiga de teste, pode apagar.', 'player', 'build', 40, 'mock-antiga'),
  ];
  const saveNotes = () => store.set('notes', notes);
  const clean = (text: unknown) => String(text ?? '').replace(/[\s\p{Cc}]+/gu, ' ').trim();
  const count = (text: string) => [...text].length;
  const inScope = (scope: Note['scope'], build: string | null) => notes.filter((n) => n.scope === scope && (scope === 'player' || n.build_id === build));
  const chars = (list: Note[]) => list.reduce((sum, n) => sum + count(n.text), 0);
  const nfail = (code: string, error: string) => ({ ok: false as const, code, error });
  const nameOf = (id: string | null) => (id ? (find(id)?.row.name ?? null) : null);
  /** The build a request means: its `build`, else the active one; null for player notes. */
  const resolve = (req: { scope: Note['scope']; build?: string }): { build: string | null } | ReturnType<typeof nfail> => {
    if (req.scope === 'player') return { build: null };
    const id = req.build ?? active;
    if (!id) return nfail('NO_BUILD_LOADED', 'No active build.');
    if (!find(id) && !notes.some((n) => n.build_id === id)) return nfail('NOT_FOUND', 'Build not found.');
    return { build: id };
  };
  const emit = (action: NotesChange['action'], scope: Note['scope'], build: string | null, note: Note | null, previous: Note | null) =>
    noteListeners.forEach((cb) => cb({ action, scope, build_id: build, build_name: nameOf(build), note, previous, by: 'player', at: now() }));
  /** NOTES_FULL when the scope would pass its limits with `next` in place of `replacing`. */
  const fits = (scope: Note['scope'], build: string | null, next: string, replacing?: string) => {
    const list = inScope(scope, build).filter((n) => n.id !== replacing);
    return list.length + 1 <= LIMITS.scope_notes && chars(list) + count(next) <= LIMITS.scope_chars;
  };

  const notesOverview = (req?: { build?: string }) => {
    const buildId = req?.build && find(req.build) ? req.build : active;
    const player = inScope('player', null);
    const build = buildId ? inScope('build', buildId) : [];
    const known = new Set(BUILDS.map((b) => b.row.id));
    const orphanIds = [...new Set(notes.filter((n) => n.scope === 'build' && n.build_id && !known.has(n.build_id)).map((n) => n.build_id!))];
    return {
      ok: true as const,
      limits: LIMITS,
      player: { notes: player, chars: chars(player), unreadable: false },
      build: buildId ? { id: buildId, name: nameOf(buildId) ?? '', notes: build, chars: chars(build), unreadable: false } : null,
      active_build_id: active,
      orphans: orphanIds.map((id) => {
        const list = inScope('build', id);
        return { build_id: id, notes: list, unreadable: false, updated_at: list.map((n) => n.updated_at).sort().at(-1) ?? now() };
      }),
    };
  };

  const appConfig = (): AppConfig =>
    store.get<AppConfig>('app', { version: 1, updates: { autoCheck: false }, ui: { lang: 'pt-BR', appScale: 1 }, window: { disableGpu: false } });

  const update: UpdateStatus = { state: 'idle', current: '0.0.0-ui', kind: 'dev' };

  return {
    isElectron: false,
    copilot: {
      status: async () => status(),
      dismissPobChange: async () => status(),
      freshness: {
        check: async () => {
          await wait(900);
          store.set('freshness', { ...store.get('freshness', { seenGame: '9.1.0b', seenPob: '' }), checked: now() });
          for (const cb of freshnessListeners) cb({});
          return status();
        },
        dismiss: async () => {
          store.set('freshness', { checked: store.get<{ checked: string | null }>('freshness', { checked: now() }).checked, seenGame: forumStatus(config()).enabled ? '9.1.0c hotfix' : '9.1.0c', seenPob: '9.9.0' });
          return status();
        },
        listen: (cb) => {
          freshnessListeners.add(cb);
          return () => freshnessListeners.delete(cb);
        },
      },
      providers: async () => ['claude-code', 'anthropic', 'openai-compatible'],
      save: async (cfg, key) => {
        await wait(260);
        const before = config();
        // As the real host: a new address drops the key saved for the old one.
        if (cfg.provider === 'openai-compatible' && before.url !== cfg.url) setSecret('openai-compatible', null);
        if (key !== undefined && cfg.provider && cfg.provider !== 'claude-code') setSecret(cfg.provider, key);
        store.set(cfgKey, { ...before, ...cfg });
        return status();
      },
      test: async () => {
        await wait(700);
        const c = config();
        if (!c.provider) return { ok: false, code: 'NO_PROVIDER', error: 'No provider.' };
        const r = readiness(c).find((p) => p.id === c.provider);
        return r?.ready ? { ok: true } : { ok: false, code: r?.reasonCode ?? 'NOT_READY', error: 'Provider not ready.' };
      },
      poe2dbKey: async (key) => {
        await wait(260);
        setSecret('poe2db', key);
        return status();
      },
      // Same rules as the main process mock: any key works except ones with "invalid" or fc-000…
      poe2dbTest: async (key) => {
        await wait(600);
        if (!key && !secrets().poe2db) return { ok: false, code: 'NO_KEY', error: 'No key.' };
        if (key && (/invalid/i.test(key) || /^fc-0+$/.test(key))) return { ok: false, code: 'AUTH', error: 'Refused.' };
        return { ok: true, remaining_credits: 500, plan_credits: 1000, period_end: null };
      },
      effort: async (value) => {
        store.set('effort', value);
        return status();
      },
      jevSet: async (cfg) => {
        await wait(220);
        store.set(`${cfgKey}-jev`, { switch: cfg.enabled, route: cfg.route });
        return status();
      },
      jevKey: async (key) => {
        await wait(260);
        setSecret('jev', key);
        return status();
      },
      jevTest: async (key) => {
        await wait(600);
        if (!key && !secrets().jev) return { ok: false, code: 'NO_KEY' };
        if (key && /invalid/i.test(key)) return { ok: false, code: 'UNAUTHORIZED' };
        return { ok: true, model: status().jev!.model };
      },
      call,
      list: async () => {
        await wait(150);
        return conversations().map((c) => ({ id: c.id, title: c.title, mode: c.mode, createdAt: c.createdAt, updatedAt: c.updatedAt, messageCount: c.turns.length * 2 }));
      },
      get: async (id) => {
        await wait(200);
        // Read back like copilot-ipc.cjs `history`: calls first, the whole text in `done`, no `data`.
        return (conversations().find((c) => c.id === id)?.turns ?? []).map((turn) => {
          const calls: EventData[] = turn.events.flatMap((e): EventData[] =>
            e.type === 'tool_call' ? [e] : e.type === 'tool_result' ? [{ ...e, data: undefined }] : [],
          );
          const text = turn.events.flatMap((e) => (e.type === 'text_delta' ? [e.text] : [])).join('');
          const error = turn.events.find((e) => e.type === 'error');
          const end: EventData[] = [...(text || !error ? [{ type: 'done' as const, message: text }] : []), ...(error ? [error] : [])];
          return { ...turn, events: [...calls, ...end] };
        });
      },
      delete: async (id) => {
        store.set('conversations', conversations().filter((c) => c.id !== id));
      },
      send: (conversationId, text) => send(conversationId, text),
      confirm: async (id, yes) => {
        confirmations.get(id)?.(yes);
      },
      cancel: async (id) => {
        cancelled.add(id);
        for (const resolve of confirmations.values()) resolve(false);
      },
      listen: (cb) => {
        eventListeners.add(cb);
        return () => eventListeners.delete(cb);
      },
      notes: {
        list: async (req) => {
          await wait(160);
          return notesOverview(req);
        },
        add: async (req) => {
          await wait(160);
          const where = resolve(req);
          if ('ok' in where) return where;
          const text = clean(req.text);
          if (!text) return nfail('INVALID_ARGS', 'Empty note.');
          if (count(text) > LIMITS.note_chars) return nfail('NOTE_TOO_LONG', 'Note too long.');
          const same = inScope(req.scope, where.build).find((n) => n.text.toLowerCase() === text.toLowerCase());
          if (same) return { ok: true, note: same, duplicate: true };
          if (!fits(req.scope, where.build, text)) return nfail('NOTES_FULL', 'Notes full.');
          const note: Note = { ...seed(text, 'player', req.scope, 0, where.build ?? undefined), created_at: now(), updated_at: now() };
          notes.push(note);
          saveNotes();
          emit('add', req.scope, where.build, note, null);
          return { ok: true, note, duplicate: false };
        },
        update: async (req) => {
          await wait(160);
          const where = resolve(req);
          if ('ok' in where) return where;
          const i = notes.findIndex((n) => n.id === req.id && n.scope === req.scope && (n.build_id ?? null) === where.build);
          if (i < 0) return nfail('NOT_FOUND', 'Note not found.');
          const previous = notes[i]!;
          const text = clean(req.text);
          if (!text) return nfail('INVALID_ARGS', 'Empty note.');
          if (count(text) > LIMITS.note_chars) return nfail('NOTE_TOO_LONG', 'Note too long.');
          if (text === previous.text) return { ok: true, note: previous, previous, unchanged: true };
          if (!fits(req.scope, where.build, text, previous.id)) return nfail('NOTES_FULL', 'Notes full.');
          const note: Note = { ...previous, text, origin: 'player', updated_at: now() };
          notes[i] = note;
          saveNotes();
          emit('update', req.scope, where.build, note, previous);
          return { ok: true, note, previous, unchanged: false };
        },
        remove: async (req) => {
          await wait(160);
          const where = resolve(req);
          if ('ok' in where) return where;
          const i = notes.findIndex((n) => n.id === req.id && n.scope === req.scope && (n.build_id ?? null) === where.build);
          if (i < 0) return nfail('NOT_FOUND', 'Note not found.');
          const [removed] = notes.splice(i, 1);
          saveNotes();
          emit('remove', req.scope, where.build, null, removed!);
          return { ok: true, removed: removed! };
        },
        restore: async (req) => {
          await wait(160);
          const where = resolve(req);
          if ('ok' in where) return where;
          if (!req.note?.id || !req.note.text) return nfail('INVALID_ARGS', 'Whole note needed.');
          const i = notes.findIndex((n) => n.id === req.note.id);
          const previous = i >= 0 ? notes[i]! : null;
          if (!fits(req.scope, where.build, req.note.text, req.note.id)) return nfail('NOTES_FULL', 'Notes full.');
          if (i >= 0) notes[i] = req.note;
          else notes.push(req.note);
          notes.sort((a, b) => a.created_at.localeCompare(b.created_at));
          saveNotes();
          emit('restore', req.scope, where.build, req.note, previous);
          return { ok: true, note: req.note, previous };
        },
        clearOrphan: async (req) => {
          await wait(160);
          if (find(req.build)) return nfail('CONFLICT', 'The build exists.');
          const before = notes.length;
          for (let i = notes.length - 1; i >= 0; i--) if (notes[i]!.build_id === req.build) notes.splice(i, 1);
          saveNotes();
          emit('clear', 'build', req.build, null, null);
          return { ok: true, build_id: req.build, removed: before - notes.length };
        },
        listen: (cb) => {
          noteListeners.add(cb);
          return () => noteListeners.delete(cb);
        },
      },
    },
    get campaign() {
      campaignMock ??= campaignFactory?.();
      return campaignMock;
    },
    config: {
      get: async () => appConfig(),
      set: async (cfg) => {
        store.set('app', cfg);
        return true;
      },
    },
    state: {
      get: async () => store.get<Record<string, unknown> | null>('state', null),
      set: async (data) => {
        store.set('state', data);
        return true;
      },
    },
    clipboard: {
      write: async (text) => {
        await navigator.clipboard?.writeText(text);
        return true;
      },
    },
    files: {
      saveExport: async (fileName) => `C:\\Users\\simulado\\Documents\\Lodestar\\${fileName}`,
      openExports: async () => '',
      openExternal: async (url) => {
        window.open(url, '_blank', 'noopener');
        return true;
      },
    },
    pob: {
      validate: async (pobPath) => ({ ok: true, data: { valid: true, path: pobPath, version: '0.26.0', tested: 'yes' } }),
      pickFolder: async () => null,
    },
    pobManaged: {
      status: async () => ({ ok: true, status: managedStatus() }),
      check: async () => {
        await wait(500);
        return managedReply({ latest: { version: MANAGED_LATEST, checkedAt: Date.now() } });
      },
      set: async (patch) => managedReply(patch),
      install: async () => {
        managedInstall();
        return managedReply();
      },
      cancel: async () => {
        clearInterval(managedTimer);
        managedJob = null;
        return managedReply();
      },
      rollback: async () => {
        const m = managedSaved();
        if (!m.previous || !m.current) return { ok: false, code: 'NO_PREVIOUS', error: 'There is no previous version to go back to.', status: managedStatus() };
        const base = managedStatus().baseDir;
        return managedReply({ current: { ...m.current, version: m.previous.version, path: `${base}\\${m.previous.version}` }, previous: { version: m.current.version }, held: m.current.version });
      },
      pickDir: async (reset) => managedReply({ customDir: reset !== true, current: null, previous: null }),
      onChanged: (cb) => {
        managedListeners.add(cb);
        return () => managedListeners.delete(cb);
      },
    },
    update: {
      get: async () => update,
      check: async () => {
        await wait(900);
        const next: UpdateStatus = { ...update, state: 'none', checkedAt: Date.now() };
        updateListeners.forEach((cb) => cb(next));
        return next;
      },
      install: async () => {},
      onStatus: (cb) => {
        updateListeners.add(cb);
        return () => updateListeners.delete(cb);
      },
    },
  };
}
