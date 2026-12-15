'use strict';
/**
 * Copilot tools over the craft service (main/src/copilot/craft/craft.cjs): what can roll on the next step, the chance
 * of a target and what it costs to try, once or until it hits.
 * Every answer names the source of the weights (community estimate, or none: uniform) and warns that the chance is an
 * estimate (docs/decisoes.md D19). What is not calculated (Vaal, desecration, routes with several steps) fails with
 * NOT_MODELED instead of a guess. Nothing here touches the game or the trade site.
 */
const { CopilotError } = require('../errors.cjs');

function craftOf(ctx, deps) {
  const c = ctx?.services?.craft || deps?.craft;
  if (!c) throw new CopilotError('UNAVAILABLE', 'Craft data is not available in this session.');
  return c;
}

const str = (description, extra = {}) => ({ type: 'string', description, ...extra });
const side = { type: 'string', enum: ['prefix', 'suffix'] };

const targetProps = {
  item_class: str(
    'Item class: an id such as "Rings", "Amulets", "Bows", "Body_Armours_str" or a name in English or Portuguese ("ring", "anéis"). Armour classes also need attribute.',
    { minLength: 1, maxLength: 60 },
  ),
  attribute: {
    type: 'string',
    enum: ['str', 'dex', 'int', 'str_dex', 'str_int', 'dex_int', 'str_dex_int'],
    description:
      'Defence type of an armour base (str = armour, dex = evasion, int = energy shield).',
  },
  base: str(
    'Base item name instead of item_class (e.g. "Sapphire Ring"); it also decides the implicit.',
    { minLength: 1, maxLength: 80 },
  ),
  item_level: {
    type: 'integer',
    minimum: 1,
    maximum: 100,
    default: 82,
    description: 'Item level: it limits which tiers can roll.',
  },
};

const stepProps = {
  action: {
    type: 'string',
    maxLength: 60,
    default: 'exalt',
    description:
      'Currency, by id or name. Covered: transmute (Orb of Transmutation, Normal item), augment (Orb of Augmentation, Magic), regal (Regal Orb, Magic), exalt (Exalted Orb, Rare), chaos (Chaos Orb, Rare: removes one modifier, adds one). Anything else (vaal, alchemy, annul, essence, bone...) answers NOT_MODELED.',
  },
  currency_tier: {
    type: 'string',
    enum: ['normal', 'greater', 'perfect'],
    default: 'normal',
    description: 'Greater and Perfect orbs only add modifiers of a higher required level.',
  },
  omens: {
    type: 'array',
    maxItems: 2,
    items: str('Omen name, e.g. "Omen of Sinistral Exaltation".', { minLength: 1, maxLength: 60 }),
    description:
      'Omens active for this use. Covered: Sinistral/Dextral Exaltation, Sinistral/Dextral Erasure, Whittling.',
  },
  item: {
    type: 'object',
    description:
      'State of the item before the step. Default: the rarity the currency needs, with no modifiers (a Rare with every slot open for exalt and chaos, so describe the real item).',
    properties: {
      rarity: { type: 'string', enum: ['normal', 'magic', 'rare'] },
      mods: {
        type: 'array',
        maxItems: 6,
        description: 'Modifiers already on the item: each blocks its own family and takes a slot.',
        items: {
          type: 'object',
          properties: {
            mod: str('Family id or words of the stat text.', { minLength: 1, maxLength: 120 }),
            side,
          },
          required: ['mod'],
          additionalProperties: false,
        },
      },
      prefixes: {
        type: 'integer',
        minimum: 0,
        maximum: 4,
        description: 'Total prefixes on the item, when not all are named in mods.',
      },
      suffixes: {
        type: 'integer',
        minimum: 0,
        maximum: 4,
        description: 'Total suffixes on the item, when not all are named in mods.',
      },
    },
    additionalProperties: false,
  },
};

const leagueProp = {
  league: str('League id for the prices (default: the current trade league).', { maxLength: 80 }),
};

function createTools(deps = {}) {
  return [
    {
      name: 'get_craft_pool',
      description:
        'Modifiers that can roll on the next use of a crafting currency on an item, with the estimated chance of each (per family and per tier), for one item class, item level and item state. ' +
        'Use it to answer "what can roll here" and to find the family id of a modifier. The chances are estimates: the answer names weights_source and, when the class has weight estimates, the same chance with equal weights (chance_uniform_pct). ' +
        'Covers one random modifier added by Transmutation, Augmentation, Regal, Exalted and Chaos orbs. Not covered: Vaal, desecration, Orb of Chance, recombination.',
      inputSchema: {
        type: 'object',
        properties: {
          ...targetProps,
          ...stepProps,
          query: str(
            'Filter by family id or by words of the stat text, English or Portuguese ("maximum life", "resistência a fogo").',
            { maxLength: 120 },
          ),
          side: { ...side, description: 'Only prefixes or only suffixes.' },
          include_tiers: {
            type: 'boolean',
            description:
              'List every tier of each modifier (default: only when 3 or fewer modifiers are returned).',
          },
          limit: { type: 'integer', minimum: 1, maximum: 50, default: 15 },
          offset: { type: 'integer', minimum: 0, maximum: 1000, default: 0 },
        },
        additionalProperties: false,
      },
      handler: async (args, ctx) => craftOf(ctx, deps).pool(args),
    },
    {
      name: 'list_craft_materials',
      description:
        'Crafting materials with what each does, its market price (Divine and Exalted, with source and as_of) and whether the chance tools cover it. ' +
        'kind: currency (orbs), omen, essence or bone (the last two depend on the item class). The answer also lists what no tool estimates (not_covered).',
      inputSchema: {
        type: 'object',
        properties: {
          kind: {
            type: 'string',
            enum: ['currency', 'omen', 'essence', 'bone'],
            default: 'currency',
          },
          item_class: targetProps.item_class,
          attribute: targetProps.attribute,
          base: targetProps.base,
          query: str('Filter by name (or by the guaranteed modifier of an essence).', {
            maxLength: 80,
          }),
          prices: { type: 'boolean', default: true, description: 'false: skip the market prices.' },
          limit: { type: 'integer', minimum: 1, maximum: 25, default: 25 },
          offset: { type: 'integer', minimum: 0, maximum: 1000, default: 0 },
          ...leagueProp,
        },
        additionalProperties: false,
      },
      handler: async (args, ctx) => craftOf(ctx, deps).materials(args),
    },
    {
      name: 'estimate_craft_step',
      description:
        'Estimated chance of getting one target modifier with one use of a crafting currency, and what it costs: the materials of one attempt at market price and, with repeat "until_hit", the number of attempts (mean, median, 90th percentile) and the expected cost of insisting. ' +
        'The only source of craft odds and craft cost: always tell the player it is an estimate and name weights_source; when weights_kind is "uniform" say the calculation is uniform; chance_uniform_pct shows how much the answer depends on the estimated weights. ' +
        'Covers Transmutation, Augmentation, Regal, Exalted and Chaos orbs, one step. Repeating is calculated for Transmutation (fresh base, or Orb of Annulment to undo) and, as an approximation, for Chaos; other cases answer supported: false with the reason. ' +
        'Not covered (error NOT_MODELED): Vaal, desecration, Orb of Chance, recombination, routes with several steps. Never fill those gaps with your own numbers.',
      inputSchema: {
        type: 'object',
        properties: {
          ...targetProps,
          ...stepProps,
          target: {
            type: 'object',
            description: 'The modifier wanted.',
            properties: {
              mod: str(
                'Family id from get_craft_pool (e.g. "IncreasedLife") or words of the stat text, English or Portuguese ("maximum life", "vida máxima").',
                { minLength: 1, maxLength: 120 },
              ),
              side,
              min_tier: {
                type: 'integer',
                minimum: 1,
                maximum: 20,
                description: 'Worst tier accepted (1 = best). Default: any tier.',
              },
            },
            required: ['mod'],
            additionalProperties: false,
          },
          repeat: {
            type: 'string',
            enum: ['once', 'until_hit'],
            default: 'once',
            description: 'until_hit: attempts and cost of repeating until the target appears.',
          },
          reset: {
            type: 'string',
            enum: ['new_base', 'annulment'],
            default: 'new_base',
            description:
              'With transmute and until_hit: what undoes a miss (a fresh Normal base, or one Orb of Annulment).',
          },
          base_price_exalted: {
            type: 'number',
            minimum: 0,
            description:
              'Price of one Normal base in Exalted Orbs, given by the player, to include the bases in the cost (reset new_base).',
          },
          prices: {
            type: 'boolean',
            default: true,
            description: 'false: skip the market prices (chance and attempts only).',
          },
          ...leagueProp,
        },
        required: ['target'],
        additionalProperties: false,
      },
      handler: async (args, ctx) => craftOf(ctx, deps).step(args),
    },
  ];
}

module.exports = { createTools };
