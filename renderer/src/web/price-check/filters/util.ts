import type { NumFilter } from './interfaces';
import type { ItemMod, ModPart } from '../../../parser/item-parser';

export function lineText(parts: ModPart[]): string {
  return parts.map((p) => p.text ?? p.shown ?? '').join('');
}

export function typesFor(mod: ItemMod, itemClass = ''): string[] {
  // Like EE2: relic explicits are "sanctum" mods on the trade site.
  if (itemClass === 'Relics' && !mod.origin && ['prefix', 'suffix', 'unique', 'explicit'].includes(mod.kind)) return ['sanctum'];
  if (mod.origin === 'fractured') return ['fractured', 'explicit'];
  if (mod.origin === 'crafted') return ['crafted', 'explicit'];
  if (mod.origin === 'desecrated' || mod.kind === 'desecrated') return ['desecrated', 'explicit'];
  if (mod.kind === 'implicit') return ['implicit', 'explicit'];
  if (mod.kind === 'rune') return ['rune', 'implicit'];
  if (mod.kind === 'enchant') return ['enchant'];
  return ['explicit', 'fractured', 'crafted', 'desecrated'];
}

export function value(values: number[]): number | null {
  if (!values.length) return null;
  // "Adds # to #" uses the average of the two values.
  return values.length >= 2 ? (values[0] + values[1]) / 2 : values[0];
}

export function bounds(parts: ModPart[]): { lo: number; hi: number } | null {
  const ranged = parts.filter(
    (p) => p.value !== undefined && p.min !== undefined && p.max !== undefined,
  );
  if (!ranged.length) return null;
  const avg = (f: (p: ModPart) => number) =>
    ranged.slice(0, 2).reduce((a, p) => a + f(p), 0) / Math.min(2, ranged.length);
  // Some uniques print the range backwards, e.g. 23(30-20)% reduced.
  return { lo: avg((p) => Math.min(p.min!, p.max!)), hi: avg((p) => Math.max(p.min!, p.max!)) };
}

// The game shows at most two.
const MAX_DECIMALS = 2;

// Lowers the value the game shows by the percentage, rounding down to its precision (1.5 → 1.3 at 10%).
// The tier range is ignored, otherwise broad search barely moved the minimum (62 → 61).
export function withRange(
  v: number,
  percent: number,
  _b?: { lo: number; hi: number } | null,
): { min: number; max: number | null } {
  const f = percent / 100;
  const reduced = v >= 0 ? v * (1 - f) : v * (1 + f);
  return { min: floorLike(v, reduced), max: null };
}

// Rounds `x` down to the precision the game shows for `v`.
function floorLike(v: number, x: number): number {
  const decimals = Number.isInteger(v) ? 0 : Math.min(MAX_DECIMALS, String(v).split('.')[1]?.length ?? 0);
  const scale = 10 ** decimals;
  // The tiny epsilon keeps float noise (0.15 × 3 = 0.44999…) from rounding a step down.
  return Math.floor(x * scale + 1e-9) / scale;
}

// Like EE2 for uniques: the percentage is of the roll spread, never below the worst roll; a perfect roll is searched exactly.
export function uniqueRange(v: number, percent: number, b: { lo: number; hi: number }): { min: number; max: number | null } {
  if (v >= b.hi) return { min: v, max: null };
  return { min: Math.max(b.lo, floorLike(v, v - ((b.hi - b.lo) * percent) / 100)), max: null };
}

export const num = (v: string | undefined): number | null => {
  const m = /-?\d+(?:[.,]\d+)?/.exec(v ?? '');
  return m ? parseFloat(m[0].replace(',', '.')) : null;
};

export function avgRange(text: string): number {
  const m = [...text.matchAll(/(\d+(?:\.\d+)?)\s*[-–]\s*(\d+(?:\.\d+)?)/g)];
  return m.reduce((a, x) => a + (parseFloat(x[1]) + parseFloat(x[2])) / 2, 0);
}

export const nf = (v: number | null | undefined, enabled = false): NumFilter => ({
  enabled: enabled && !!v,
  min: v ?? null,
  max: null,
});

// Lower reload is better (maximum only); the others, minimum only.
export function propRange(
  propKey: string,
  v: number,
  percent: number,
): { min: number | null; max: number | null } {
  const f = percent / 100;
  const r2 = (x: number, up: boolean) =>
    (up ? Math.ceil(x * 100 - 1e-9) : Math.floor(x * 100 + 1e-9)) / 100;
  if (propKey === 'reload_time') return { min: null, max: r2(v * (1 + f), true) };
  return { min: r2(v * (1 - f), false), max: null };
}
