import type { StatFilter } from '../interfaces';
import type { ParsedItem } from '../../../../parser/item-parser';

// Isolation, Ferocity and Contempt (their order in data/anoints.json): the only oils that make an anoint worth paying for.
const HIGH_VALUE_OILS = new Set([9, 11, 12]);

// Like EE2: on an amulet or ring that can still be changed, a cheap anoint is off and hidden (the buyer can redo it); a costly one counts.
export function applyAnointRules(item: ParsedItem, stats: StatFilter[], oilsOf: (text: string) => number[] | undefined): StatFilter[] {
  if (!/^(Amulets|Rings)$/.test(item.itemClass)) return stats;
  if (item.corrupted || item.mirrored || item.sanctified) return stats;
  return stats.map((s) => {
    if (s.tag !== 'enchant' || s.origin === 'corrupted') return s;
    const oils = oilsOf(s.text);
    if (!oils?.length) return s;
    return oils.some((i) => HIGH_VALUE_OILS.has(i)) ? { ...s, enabled: true } : { ...s, enabled: false, hidden: true };
  });
}
