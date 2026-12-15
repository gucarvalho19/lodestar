type RateCurrency = 'exalted' | 'chaos';
export interface DivRate {
  value: number;
  currency: RateCurrency;
}
export interface DivRateLine {
  div: number;
  amount: number;
}

// The chosen low-price currency only when a Divine is worth at least 5 of it; otherwise Exalted.
const MIN_PREFERRED = 5;
// Rates where nothing reaches 10 per Divine are a broken reading, not a real market.
const MIN_ANY = 10;

export function pickDivRate(rates: Record<string, number> | null | undefined, core: string): DivRate | null {
  if (!rates) return null;
  const vals = Object.values(rates).filter((v) => typeof v === 'number' && Number.isFinite(v));
  if (!vals.some((v) => v >= MIN_ANY)) return null;
  if (core === 'chaos' && (rates['chaos'] ?? 0) >= MIN_PREFERRED) return { value: rates['chaos'], currency: 'chaos' };
  const ex = rates['exalted'];
  return typeof ex === 'number' && Number.isFinite(ex) && ex > 0 ? { value: ex, currency: 'exalted' } : null;
}

// 0.1 to 0.9 Divine, from the rounded rate the button shows.
export function divRateLines(value: number): DivRateLine[] {
  const r = Math.round(value);
  return Array.from({ length: 9 }, (_, i) => ({ div: (i + 1) / 10, amount: Math.round((r * (i + 1)) / 10) }));
}
