import type { PricePlan } from './interfaces';
import { DECIMAL_PROPS } from './item-classes';
import { propRange, withRange } from './util';

// 0 = exact match, 10 = broad (-10%).
export function applyRange(plan: PricePlan, percent: number): PricePlan {
  if (plan.fixedRange) return plan;
  const stats = plan.stats.map((s) => {
    if (s.value === null || s.option !== undefined) return s;
    if (s.kind === 'prop' && s.propKey && DECIMAL_PROPS.has(s.propKey))
      return { ...s, ...propRange(s.propKey, s.value, percent) };
    const b = s.lo !== undefined && s.hi !== undefined ? { lo: s.lo, hi: s.hi } : null;
    const r = withRange(s.value, percent, b);
    return { ...s, min: r.min, max: r.max };
  });
  return { ...plan, stats };
}
