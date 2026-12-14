'use strict';
const path = require('node:path');
const { randomUUID } = require('node:crypto');
// The mock keeps real player notes (same limits, errors and events as the app), in <dataDir>/mock-notes.
const { createNotes, createPlayerNotesApi } = require('../notes/notes.cjs');
const { CopilotError } = require('../errors.cjs');
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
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
  'list_notes',
  'add_note',
  'update_note',
  'remove_note',
];
// Mock build ids are UUIDs; the notes want the app's id format (lower case, digits, dashes), which a UUID already is.
function createCopilot({ dataDir } = {}) {
  const builds = new Map();
  let active = '';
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
  const toolbox = {
    list: () => tools.map((name) => ({ name, description: name, inputSchema: { type: 'object' } })),
    async call(name, args = {}) {
      await wait(280);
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
        if (!args.input?.trim()) return fail('EMPTY');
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
            warnings: ['lightning'],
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
        case 'create_progression_plan':
          return ok({ lines: ['planRes', 'planSkill'] });
        default:
          return fail('UNAVAILABLE');
      }
    },
  };
  return { toolbox, notes: createPlayerNotesApi(noteStore), shutdown() {} };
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
            durationMs: Date.now() - started,
            ...(r.ok ? { data: r.data } : { code: r.code }),
          });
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
          durationMs: Date.now() - start,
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
module.exports = { createAgent, createCopilot };
