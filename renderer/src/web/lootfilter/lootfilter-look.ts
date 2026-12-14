// Pure helpers of the appearance panel; type imports only, so the tests can load this file in Node.
import type { LootfilterIntent, LootfilterSound, LootfilterStyle, LootfilterTier } from '../background/bridge';

export const FONT_MIN = 18;
export const FONT_MAX = 45;
// What the game uses when a tier sets no size.
export const FONT_DEFAULT = 32;

export type ColorPart = 'text' | 'border' | 'background';

export const COLOR_PARTS: readonly { part: ColorPart; action: string; labelKey: string; fallback: number[] }[] = [
  { part: 'text', action: 'SetTextColor', labelKey: 'lf.look.text', fallback: [200, 200, 200, 255] },
  { part: 'border', action: 'SetBorderColor', labelKey: 'lf.look.border', fallback: [200, 200, 200, 255] },
  { part: 'background', action: 'SetBackgroundColor', labelKey: 'lf.look.background', fallback: [0, 0, 0, 180] },
];

export const SWATCHES = [
  '#ffffff', '#c8c8c8', '#000000', '#ff0000', '#f05a23', '#ffb000', '#ffff00',
  '#4ae63a', '#00d2c8', '#4f8dff', '#b26bff', '#ff6fb5', '#af6025', '#bdb287',
] as const;

export const MINIMAP_SIZES = [0, 1, 2] as const;

// Drawn in a 24x24 box.
export const SHAPE_PATHS: Readonly<Record<string, string>> = {
  Circle: 'M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18z',
  Diamond: 'M12 2L20 12L12 22L4 12z',
  Hexagon: 'M7 3.5h10l5 8.5l-5 8.5H7L2 12z',
  Square: 'M4 4h16v16H4z',
  Star: 'M12 2l2.9 6.6l7.1.7l-5.4 4.8l1.6 7.1L12 17.5l-6.2 3.7l1.6-7.1L2 9.3l7.1-.7z',
  Triangle: 'M12 3l10 18H2z',
  Cross: 'M9 3h6v6h6v6h-6v6H9v-6H3V9h6z',
  Moon: 'M15 3a9 9 0 1 0 6 13.5A8 8 0 0 1 15 3z',
  Raindrop: 'M12 2c4 6 7 9.5 7 13a7 7 0 0 1-14 0c0-3.5 3-7 7-13z',
  Kite: 'M12 2l7 7l-7 13L5 9z',
  Pentagon: 'M12 2.5l10 7.3l-3.8 11.7H5.8L2 9.8z',
  UpsideDownHouse: 'M4 3h16v10l-8 8l-8-8z',
};

const clampByte = (n: number) => Math.max(0, Math.min(255, Math.round(n)));

export const toHex = (color: readonly number[]): string =>
  '#' + color.slice(0, 3).map((n) => clampByte(n).toString(16).padStart(2, '0')).join('');

export const toPercent = (color: readonly number[]): number => Math.round(((color[3] ?? 255) / 255) * 100);

export const alphaOf = (percent: number): number => clampByte((percent / 100) * 255);

export function colorValues(hex: string, alpha: number): string[] {
  const rgb = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
  return [...rgb, clampByte(alpha)].map(String);
}

export const effectValues = (effect: LootfilterStyle['effect']): string[] =>
  effect ? (effect.temp ? [effect.color, 'Temp'] : [effect.color]) : ['None'];

export const minimapValues = (icon: LootfilterStyle['minimap']): string[] =>
  icon ? [String(icon.size), icon.color, icon.shape] : ['-1'];

export function soundOf(style: LootfilterStyle, defaultVolume = 300): LootfilterSound | null {
  if (style.sound) return { kind: 'game', id: style.sound.id, volume: style.sound.volume ?? defaultVolume };
  const custom = style.customSound;
  if (!custom) return null;
  return { kind: 'custom', file: custom.file, volume: custom.volume ?? defaultVolume, ...(custom.optional ? { optional: true } : {}) };
}

// The online filter may use sounds the app cannot write back (other ids, files in folders).
const writable = (s: LootfilterSound | null): boolean =>
  !s || (s.kind === 'game' ? Number.isInteger(s.id) && s.id >= 1 && s.id <= 16 : /^[^\\/:*?"<>|]+\.(mp3|wav|ogg)$/i.test(s.file));

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// Only what differs: a setting neither tier has is never written.
export function pasteIntents(source: LootfilterStyle, tier: Pick<LootfilterTier, 'type' | 'tier' | 'style'>): LootfilterIntent[] {
  const target = { type: tier.type, tier: tier.tier };
  const current = tier.style;
  const action = (name: string, values: string[]): LootfilterIntent => ({ type: 'set-action', target, action: name, values });
  const out: LootfilterIntent[] = [];
  for (const { part, action: name } of COLOR_PARTS)
    if (!same(source[part], current[part])) out.push(action(name, (source[part] ?? []).map(String)));
  if (source.fontSize !== current.fontSize) out.push(action('SetFontSize', source.fontSize ? [String(source.fontSize)] : []));
  if (!same(source.effect, current.effect)) out.push(action('PlayEffect', effectValues(source.effect)));
  if (!same(source.minimap, current.minimap)) out.push(action('MinimapIcon', minimapValues(source.minimap)));
  const sound = soundOf(source);
  if (writable(sound) && !same(sound, soundOf(current))) out.push({ type: 'set-sound', target, sound });
  return out;
}
