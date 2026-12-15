import type { PricePlan, PricePreset } from './interfaces';
import { canonicalClass } from './item-classes';
import { createExchangePlan } from './create-exchange-plan';
import { createGemPlan } from './create-gem-filters';
import { createBasePlan, createItemPlan } from './create-item-filters';
import { createStatFilters } from './create-stat-filters';
import { applyPreset } from './create-presets';
import type { ParsedItem } from '../../../parser/item-parser';
import type { PriceDataService } from '../trade/price-data.service';

export function buildPlan(rawItem: ParsedItem, data: PriceDataService, range: number, preset: PricePreset = 'pseudo'): PricePlan {
  const item: ParsedItem = { ...rawItem, itemClass: canonicalClass(rawItem.itemClass) };
  const base = createBasePlan(item);

  const exchange = createExchangePlan(item, data, base);
  if (exchange) return exchange;
  if (item.rarity === 'Gem' || /Gems$/.test(item.itemClass)) return createGemPlan(item, base);

  const plan = createItemPlan(item, data, base);
  if (plan.mode === 'unsupported') return plan;
  // No mod comes checked: only the pseudo mods and important properties.
  const { stats, unmatched } = createStatFilters(item, data, range, plan.isWaystone);
  return applyPreset(item, plan, stats, unmatched, range, preset, data);
}
