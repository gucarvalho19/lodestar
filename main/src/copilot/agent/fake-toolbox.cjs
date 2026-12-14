'use strict';

// Toolbox with fictional data, for the terminal chat (--fake-tools) and for
// tests while the real engine is not wired in. Same contract as the core
// toolbox: list() and call(name, args, opts) => { ok, data } | { ok:false, code, error }.
// Every result says it is test data.
const SOURCE_NOTE = 'DADOS FICTÍCIOS de teste (--fake-tools), não vêm do PoB2 nem do mercado';

function createFakeToolbox({ now = () => new Date() } = {}) {
  const state = { revisions: [{ id: 'rev_1', note: 'importação inicial', at: iso(now(), -60) }], equipped: {} };

  const tools = [
    {
      name: 'get_character_state',
      description:
        'Returns the character/build snapshot the app has loaded: class, ascendancy, level, main skill, and when it was imported (as_of). Call this before simulating, to check that a build is loaded and how old it is.',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      handler: () => ({
        source: SOURCE_NOTE,
        as_of: iso(now(), -5),
        character: { name: 'ExiladoDeTeste', class: 'Sorceress', ascendancy: 'Stormweaver', level: 68, main_skill: 'Spark' },
        revisions: state.revisions.length,
        equipped_changes: Object.keys(state.equipped),
      }),
    },
    {
      name: 'calc_stats',
      description:
        'Runs the build through the engine and returns offence and defence numbers (DPS, life, energy shield, resistances) with source, as_of, assumptions and warnings.',
      inputSchema: {
        type: 'object',
        properties: { scenario: { type: 'string', enum: ['default', 'boss'], description: 'Enemy configuration.' } },
        additionalProperties: false,
      },
      handler: (args) => ({
        source: `fake-engine (${SOURCE_NOTE})`,
        as_of: iso(now(), 0),
        scenario: args.scenario || 'default',
        stats: { dps: args.scenario === 'boss' ? 39120.4 : 48213.7, life: 3120, energy_shield: 2410, fire_res: 75, cold_res: 75, lightning_res: 61, chaos_res: -12 },
        assumptions: { enemy: args.scenario === 'boss' ? 'boss (pinnacle)' : 'padrão', charges: 'nenhuma' },
        warnings: ['Valores fictícios de teste.'],
      }),
    },
    {
      name: 'simulate_item',
      description:
        'Simulates equipping an item (game item text, as copied with Ctrl+C) in place of the current one in its slot, and returns before/after numbers and the difference. Does not change the saved build.',
      inputSchema: {
        type: 'object',
        properties: {
          item_text: { type: 'string', minLength: 1, description: 'Item text copied from the game.' },
          slot: { type: 'string', enum: ['weapon', 'offhand', 'helmet', 'body', 'gloves', 'boots', 'amulet', 'ring1', 'ring2', 'belt'] },
        },
        required: ['item_text'],
        additionalProperties: false,
      },
      handler: (args) => ({
        source: `fake-engine (${SOURCE_NOTE})`,
        as_of: iso(now(), 0),
        slot: args.slot || 'ring1',
        before: { dps: 48213.7, life: 3120, lightning_res: 61 },
        after: { dps: 51877.9, life: 3015, lightning_res: 75 },
        delta_pct: { dps: 7.6, life: -3.4 },
        warnings: ['Valores fictícios de teste.'],
      }),
    },
    {
      name: 'get_market_price',
      description: 'Returns an aggregated market price for a named item or currency, with source, as_of and confidence.',
      inputSchema: {
        type: 'object',
        properties: { name: { type: 'string', minLength: 1 } },
        required: ['name'],
        additionalProperties: false,
      },
      handler: (args) => ({
        source: `fake-market (${SOURCE_NOTE})`,
        as_of: iso(now(), -180),
        name: args.name,
        price: { min: 8, max: 12, currency: 'exalted' },
        confidence: 'baixa',
      }),
    },
    {
      name: 'save_revision',
      description: 'Saves the current build as a new revision, with a note. Changes saved data: the app asks the player to confirm.',
      inputSchema: {
        type: 'object',
        properties: { note: { type: 'string', maxLength: 200 } },
        required: ['note'],
        additionalProperties: false,
      },
      handler: (args) => {
        const rev = { id: `rev_${state.revisions.length + 1}`, note: args.note, at: iso(now(), 0) };
        state.revisions.push(rev);
        return { saved: true, revision: rev, source: SOURCE_NOTE, as_of: rev.at };
      },
    },
  ];

  return {
    state,
    list() {
      return tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema }));
    },
    async call(name, args) {
      const t = tools.find((x) => x.name === name);
      if (!t) return { ok: false, code: 'UNKNOWN_TOOL', error: `no tool ${name}` };
      try {
        return { ok: true, data: await t.handler(args || {}) };
      } catch (err) {
        return { ok: false, code: 'TOOL_FAILED', error: err?.message || String(err) };
      }
    },
  };
}

function iso(d, minutes) {
  return new Date(d.getTime() + minutes * 60_000).toISOString();
}

module.exports = { createFakeToolbox };
