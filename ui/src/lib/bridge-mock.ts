// Simulated window.exilado for the browser (`npm run ui:dev`). Everything here is invented: build names, classes,
// skills, items and numbers are not game data and must stay that way (CLAUDE.md, clean-room and GGG rules).
// It answers the same shapes as the real tools (see ./tool-types.ts) so screens built against it work in the app.
// Tools it does not know answer `ok: false` with code MOCK_UNSUPPORTED: add them here when a screen needs them.
import type { Args, Config, EventData, Note, NotesChange, Status, Turn } from '@ipc/copilot';
import type { AppConfig, ExiladoBridge, UpdateStatus } from '@ipc/types';
import type { BuildRow, BuildSummary, CalcStats } from './tool-types';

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
        { index: 1, label: null, main: true, enabled: true, granted_by: null, skills: ['Faísca Encadeada'], supports: ['Eco Rápido', 'Perfuração', 'Foco Elemental', 'Cadência'] },
        { index: 2, label: 'Auras', main: false, enabled: true, granted_by: null, skills: ['Aura de Condutância'], supports: ['Eficiência'] },
        { index: 3, label: null, main: false, enabled: true, granted_by: 'Cajado', skills: ['Orbe Estático'], supports: [] },
        { index: 4, label: 'Movimento', main: false, enabled: false, granted_by: null, skills: ['Passo Fantasma'], supports: ['Rapidez'] },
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

export function createMockBridge(): ExiladoBridge {
  let active = BUILDS[0]!.row.id;
  const find = (ref: unknown) => BUILDS.find((b) => b.row.id === (ref || active) || b.row.name === ref);
  const eventListeners = new Set<Listener<{ conversationId: string; event: EventData }>>();
  const noteListeners = new Set<Listener<NotesChange>>();
  const notes: Note[] = [];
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

  const config = (): Config =>
    store.get<Config>('copilot', {
      enabled: true,
      wiki: true,
      repoe: true,
      poe2db: false,
      provider: 'claude-code',
      model: 'sonnet',
      url: '',
      pobPath: 'C:\\PoB2 (simulado)',
      language: 'pt-BR',
    });

  const status = (): Status => ({
    config: config(),
    effort: { value: store.get('effort', ''), options: ['', 'low', 'medium', 'high', 'xhigh', 'max'] },
    pob: {
      path: config().pobPath,
      version: '0.26.0',
      tested: 'yes',
      tested_latest: '0.26.0',
      build_planner_export: true,
      build_planner_export_since: '0.21.0',
    },
    pobChange: null,
    keys: [],
    models: { 'claude-code': 'sonnet' },
    providers: [
      { id: 'claude-code', ready: true },
      { id: 'anthropic', ready: false, reasonCode: 'NO_KEY' },
      { id: 'openai-compatible', ready: false, reasonCode: 'NO_URL' },
    ],
    mock: true,
    error: '',
    tools: ['list_builds', 'load_build', 'get_build_summary', 'calc_stats', 'get_engine_status'],
  });

  const ok = (data: object) => ({ ok: true as const, data: { source: SOURCE, as_of: now(), ...data } });
  const fail = (code: string, error: string) => ({ ok: false as const, code, error });

  async function call(name: string, args: Args) {
    await wait(220 + Math.random() * 260);
    if (name === 'list_builds')
      return ok({ builds: BUILDS.map((b) => ({ ...b.row, active: b.row.id === active })), active });
    if (name === 'get_engine_status')
      return ok({ pob: status().pob, pob_error: null, pob_change: null, build_source: 'mock', build_count: BUILDS.length });
    const extra = mockTools.get(name);
    if (extra) {
      const hit = find(args.build);
      try {
        return ok(await extra(args, { build: hit ? { id: hit.row.id, name: hit.row.name, revision: hit.row.current_revision } : null }));
      } catch (err) {
        const e = err as { code?: string; error?: string };
        return fail(e?.code || 'MOCK_ERROR', e?.error || String(err));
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
        return ok({ build: ref, ...b.summary });
      case 'calc_stats':
        return ok({ build: ref, main_skill: b.summary.main_skill, stats: b.stats, warnings: b.summary.warnings });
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

  const notesOverview = () => ({
    ok: true as const,
    limits: { note_chars: 500, scope_notes: 40, scope_chars: 8000 },
    player: { notes: notes.filter((n) => n.scope === 'player'), chars: 0, unreadable: false },
    build: { id: active, name: find(active)?.row.name ?? '', notes: notes.filter((n) => n.scope === 'build' && n.build_id === active), chars: 0, unreadable: false },
    active_build_id: active,
    orphans: [],
  });

  const appConfig = (): AppConfig =>
    store.get<AppConfig>('app', { version: 1, updates: { autoCheck: false }, ui: { lang: 'pt-BR', appScale: 1 }, window: { disableGpu: false } });

  const update: UpdateStatus = { state: 'idle', current: '0.0.0-ui', kind: 'dev' };

  return {
    isElectron: false,
    copilot: {
      status: async () => status(),
      dismissPobChange: async () => status(),
      providers: async () => ['claude-code', 'anthropic', 'openai-compatible'],
      save: async (cfg) => {
        store.set('copilot', cfg);
        return status();
      },
      test: async () => ({ ok: true }),
      poe2dbKey: async () => status(),
      poe2dbTest: async () => ({ ok: false, code: 'MOCK_UNSUPPORTED' }),
      effort: async (value) => {
        store.set('effort', value);
        return status();
      },
      jevSet: async () => status(),
      jevKey: async () => status(),
      jevTest: async () => ({ ok: false, code: 'MOCK_UNSUPPORTED' }),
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
        list: async () => notesOverview(),
        add: async (req) => {
          const note: Note = { id: crypto.randomUUID(), text: req.text, origin: 'player', created_at: now(), updated_at: now(), scope: req.scope, ...(req.scope === 'build' ? { build_id: active } : {}) };
          notes.push(note);
          noteListeners.forEach((cb) => cb({ action: 'add', scope: note.scope, build_id: note.build_id ?? null, build_name: null, note, previous: null, by: 'player', at: now() }));
          return { ok: true, note, duplicate: false };
        },
        update: async () => ({ ok: false, code: 'MOCK_UNSUPPORTED', error: 'Not simulated.' }),
        remove: async () => ({ ok: false, code: 'MOCK_UNSUPPORTED', error: 'Not simulated.' }),
        restore: async () => ({ ok: false, code: 'MOCK_UNSUPPORTED', error: 'Not simulated.' }),
        clearOrphan: async () => ({ ok: false, code: 'MOCK_UNSUPPORTED', error: 'Not simulated.' }),
        listen: (cb) => {
          noteListeners.add(cb);
          return () => noteListeners.delete(cb);
        },
      },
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
    update: {
      get: async () => update,
      check: async () => ({ ...update, state: 'none', checkedAt: Date.now() }),
      install: async () => {},
      onStatus: (cb) => {
        updateListeners.add(cb);
        return () => updateListeners.delete(cb);
      },
    },
  };
}
