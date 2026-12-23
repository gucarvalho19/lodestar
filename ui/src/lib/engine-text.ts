import type { T } from '@/i18n/i18n';

// Engine warnings arrive as "CODE: detail" in English (main/src/copilot/tools/build-tools.cjs). The screen writes
// its own sentence from the code. Ported in part from renderer/src/web/copilot/adapter.ts (`warningText`): codes not
// handled here fall back to the engine's text. Port the remaining codes when a screen shows them.

/** A word of the engine (lightning, str, spirit…) in the player's language, or the word itself. */
export function engineWord(t: T, word: string): string {
  const key = `cp.${word.toLowerCase()}`;
  const text = t(key);
  return text === key ? word : text;
}

/** PoB2 gives these as a factor (8.99) and writes them as a percentage (899%, `pc = true` in its BuildDisplayStats.lua). */
export function isFactorField(field: string): boolean {
  return field === 'CritMultiplier';
}

/** The number of a PoB2 field in the unit the screen writes it in: only the unit changes, never the measure. */
export function shownValue(field: string, value: number | null | undefined): number | null {
  if (value == null) return null;
  return isFactorField(field) ? value * 100 : value;
}

export function splitWarning(value: string): { code: string; detail: string } {
  const [code = '', ...rest] = value.split(': ');
  return { code, detail: rest.join(': ') };
}

export function warningText(t: T, locale: string, value: string): string {
  const { code, detail } = splitWarning(value);
  const n = (s: string | undefined) => (s === undefined ? '' : Number(s).toLocaleString(locale, { maximumFractionDigits: 1 }));
  const nums = detail.match(/-?\d+(?:\.\d+)?/g) ?? [];
  const word = detail.split(' ')[0] ?? '';
  switch (code) {
    case 'RESIST_BELOW_CAP':
      // "fire 75% -> 66% after the swap (cap 75%, …)": a resistance that dropped below the cap.
      if (detail.includes('->') && nums[2] !== undefined) return t('cp.RES_CAP_LOST', { element: engineWord(t, word), before: n(nums[0]), after: n(nums[1]), cap: n(nums[2]) });
      if (nums[1] !== undefined) return t('cp.RESIST_BELOW_CAP', { element: engineWord(t, word), value: n(nums[0]), cap: n(nums[1]) });
      break;
    case 'ATTRIBUTE_REQUIREMENT_UNMET':
      if (nums[1] !== undefined) return t('cp.ATTRIBUTE_REQUIREMENT_UNMET', { attribute: engineWord(t, word), have: n(nums[0]), need: n(nums[1]) });
      break;
  }
  return value;
}
