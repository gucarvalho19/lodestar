'use strict';
/**
 * Copilot tools over the market service (main/src/copilot/market/market.cjs).
 * Never searches the trade site: a specific rare gets confidence 'none' and a pointer to the app's price check / Upgrader.
 * When the knowledge service is present it is used only as a hint (is this name a unique? which slot? a plain base?).
 */
const { CopilotError } = require('../knowledge/copilot-error.cjs');
const { EXCHANGE_TYPES, STASH_TYPES } = require('../market/providers/ninja.cjs');

/** Unique slot file in PoB2 (Data/Uniques/<file>.lua) -> poe.ninja stash overview type. */
const UNIQUE_TYPE_BY_FILE = {
  amulet: 'UniqueAccessories',
  ring: 'UniqueAccessories',
  belt: 'UniqueAccessories',
  body: 'UniqueArmours',
  boots: 'UniqueArmours',
  gloves: 'UniqueArmours',
  helmet: 'UniqueArmours',
  shield: 'UniqueArmours',
  focus: 'UniqueArmours',
  quiver: 'UniqueArmours',
  flask: 'UniqueFlasks',
  charm: 'UniqueCharms',
  jewel: 'UniqueJewels',
};
const WEAPON_FILES = ['axe', 'bow', 'claw', 'crossbow', 'dagger', 'fishing', 'flail', 'mace', 'sceptre', 'spear', 'staff', 'sword', 'talisman', 'traptool', 'wand'];

function marketOf(ctx, deps) {
  const m = ctx?.services?.market || deps?.market;
  if (!m) throw new CopilotError('UNAVAILABLE', 'Market data is not available in this session.');
  return m;
}

/** Adds rarity/category hints from the knowledge index; never fails because of it. */
function hintItem(item, knowledge) {
  const it = typeof item === 'string' ? { name: item } : { ...item };
  if (!knowledge || it.category || it.rarity) return it;
  try {
    const u = knowledge.find('unique', it.name);
    if (u) {
      const d = knowledge.getUniqueItem(it.name);
      const file = d?.source && /Uniques\/(\w+)\.lua/.exec(d.source)?.[1];
      it.rarity = 'unique';
      it.category = UNIQUE_TYPE_BY_FILE[file] || (WEAPON_FILES.includes(file) ? 'UniqueWeapons' : undefined);
      return it;
    }
    if (knowledge.find('currency', it.name) || knowledge.find('socketable', it.name)) {
      it.rarity = 'currency';
      return it;
    }
    if (knowledge.find('item_base', it.name)) it.rarity = 'rare'; // a plain base name: priced by its mods, not by name
  } catch {
    /* hints are optional */
  }
  return it;
}

const str = (description, extra = {}) => ({ type: 'string', description, ...extra });
const CATEGORIES = [...EXCHANGE_TYPES, ...STASH_TYPES];
const leagueProp = { league: str('League id (default: the current trade league).', { maxLength: 80 }) };
const refreshProp = { refresh: { type: 'boolean', description: 'Ask the source again even if the cached copy is recent (at most once every 5 min per category).' } };

function createTools(deps = {}) {
  const knowledgeOf = (ctx) => ctx?.services?.knowledge || deps.knowledge || null;
  return [
    {
      name: 'list_leagues',
      description: 'Leagues the market source knows, which one is the current trade league (suggested), and the market categories available per source.',
      inputSchema: { type: 'object', properties: { ...refreshProp }, additionalProperties: false },
      handler: async (args, ctx) => {
        const m = marketOf(ctx, deps);
        const l = await m.listLeagues({ refresh: !!args.refresh });
        return { ...l, categories: m.categories() };
      },
    },
    {
      name: 'get_market_prices',
      description:
        'Market prices (in Divine Orb, with Exalted equivalent) for currency-like items (currency, runes, essences, soul cores, fragments...) and uniques, from aggregate sources (poe.ninja; GGG official exchange when available). ' +
        'Each result has price, unit, volume or listings, source, as_of (when the source made the data), age and confidence (high/medium/low/none). ' +
        'Either pass items (names, English or Portuguese; mark rarity "rare" for rares) or a category to list it. ' +
        'Limit: an aggregate is never the price of one specific rare item: rares come back with confidence "none" and no value; for them point the user to the app price check or the Upgrader.',
      inputSchema: {
        type: 'object',
        properties: {
          items: {
            type: 'array',
            maxItems: 25,
            description: 'Items to price.',
            items: {
              type: 'object',
              properties: {
                name: str('Item name, e.g. "Divine Orb", "Kaom\'s Heart", "Runa do Deserto".', { minLength: 1, maxLength: 120 }),
                rarity: { type: 'string', enum: ['currency', 'unique', 'rare', 'magic', 'normal'], description: 'Optional; rare/magic/normal are never priced.' },
                category: { type: 'string', enum: CATEGORIES, description: 'Optional source category to search (faster).' },
              },
              required: ['name'],
              additionalProperties: false,
            },
          },
          category: { type: 'string', enum: CATEGORIES, description: 'List one category instead (sorted by price, paged).' },
          query: str('Filter the listed category by name (optional).', { maxLength: 80 }),
          limit: { type: 'integer', minimum: 1, maximum: 50, default: 20 },
          offset: { type: 'integer', minimum: 0, maximum: 10000, default: 0 },
          ...leagueProp,
          ...refreshProp,
        },
        additionalProperties: false,
      },
      handler: async (args, ctx) => {
        const m = marketOf(ctx, deps);
        const k = knowledgeOf(ctx);
        const items = Array.isArray(args.items) ? args.items.map((i) => hintItem(i, k)) : undefined;
        return m.getPrices({ league: args.league, items, category: args.category, query: args.query, limit: args.limit, offset: args.offset, refresh: !!args.refresh });
      },
    },
    {
      name: 'convert_currency',
      description:
        'Convert an amount between currencies (e.g. Divine Orb, Exalted Orb, Chaos Orb or any exchange item) at the current aggregate market rate, with source, as_of and confidence. Accepts short names (div, ex, c) and Portuguese names.',
      inputSchema: {
        type: 'object',
        properties: {
          amount: { type: 'number', minimum: 0, description: 'Amount of `from`.' },
          from: str('Currency to convert from.', { minLength: 1, maxLength: 80 }),
          to: str('Currency to convert to.', { minLength: 1, maxLength: 80 }),
          ...leagueProp,
          ...refreshProp,
        },
        required: ['amount', 'from', 'to'],
        additionalProperties: false,
      },
      handler: async (args, ctx) => marketOf(ctx, deps).convert({ amount: args.amount, from: args.from, to: args.to, league: args.league, refresh: !!args.refresh }),
    },
    {
      name: 'get_price_history',
      description:
        'Recent price history and trend (up/down/flat) of a currency-like item or unique: poe.ninja 7-day daily sparkline (derived from % change) and, when available, hourly prices of the GGG official exchange (24 h). A description of the past, not a forecast.',
      inputSchema: {
        type: 'object',
        properties: {
          name: str('Item name.', { minLength: 1, maxLength: 120 }),
          rarity: { type: 'string', enum: ['currency', 'unique', 'rare', 'magic', 'normal'] },
          category: { type: 'string', enum: CATEGORIES },
          ...leagueProp,
        },
        required: ['name'],
        additionalProperties: false,
      },
      handler: async (args, ctx) => {
        const it = hintItem({ name: args.name, rarity: args.rarity, category: args.category }, knowledgeOf(ctx));
        return marketOf(ctx, deps).history({ name: args.name, league: args.league, category: it.category, rarity: it.rarity });
      },
    },
    {
      name: 'estimate_budget_options',
      description:
        'Given a budget and candidate purchases, return which fit, cheapest first, the share of the budget each takes and a greedy cheapest-first set that fits together. ' +
        'Each candidate has a price (price + currency) or is priced from the market by name; rares without a price are listed as unpriced (confidence none). ' +
        'Pass gain (and gain_label) per candidate only if it came from the build engine tools; this tool never estimates gains, it only adds gain per cost.',
      inputSchema: {
        type: 'object',
        properties: {
          budget: {
            type: 'object',
            properties: { amount: { type: 'number', minimum: 0 }, currency: str('Budget currency (default Divine Orb).', { maxLength: 80 }) },
            required: ['amount'],
            additionalProperties: false,
          },
          candidates: {
            type: 'array',
            minItems: 1,
            maxItems: 50,
            items: {
              type: 'object',
              properties: {
                name: str('Item name.', { minLength: 1, maxLength: 120 }),
                label: str('Display label (optional).', { maxLength: 120 }),
                price: { type: 'number', minimum: 0, description: 'Known price (optional; else looked up).' },
                currency: str('Currency of price (default: budget currency).', { maxLength: 80 }),
                rarity: { type: 'string', enum: ['currency', 'unique', 'rare', 'magic', 'normal'] },
                category: { type: 'string', enum: CATEGORIES },
                gain: { type: 'number', description: 'Gain from the engine (e.g. DPS % or EHP delta), optional.' },
                gain_label: str('What gain measures, e.g. "DPS %".', { maxLength: 60 }),
              },
              required: ['name'],
              additionalProperties: false,
            },
          },
          ...leagueProp,
        },
        required: ['budget', 'candidates'],
        additionalProperties: false,
      },
      handler: async (args, ctx) => {
        const k = knowledgeOf(ctx);
        const candidates = args.candidates.map((c) => (c.price != null ? c : { ...c, ...hintItem({ name: c.name, rarity: c.rarity, category: c.category }, k) }));
        return marketOf(ctx, deps).estimateBudget({ budget: args.budget, candidates, league: args.league });
      },
    },
  ];
}

module.exports = { createTools, hintItem, UNIQUE_TYPE_BY_FILE };
