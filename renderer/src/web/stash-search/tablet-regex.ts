// Stash search for the same tablets the trade search asks for, so the player can paste it in the seller's tab. Tests: npm run test:tablets.
import { type ModLang, type RegexModData, buildModSearch, modTokens, statLines } from './mod-regex';
import { SEARCH_LIMIT } from './regex';
import { VENDOR_GROUPS, optPattern } from './vendor-regex';

export interface TabletRegexInput {
  type: string;
  rarity: 'any' | 'normal' | 'magic' | 'rare';
  mode: 'any' | 'all';
  want: Record<string, number>;
  avoid: string[];
}

export function buildTabletRegex(input: TabletRegexInput, data: RegexModData, lang: ModLang): { text: string; over: boolean } {
  const tokens = modTokens(data, lang);
  const lines = new Map(statLines(data).map((l) => [l.key, l]));
  const required: string[] = [];
  if (input.type) required.push(tokens.base(input.type));
  const rarity = VENDOR_GROUPS.find((g) => g.id === 'rarity')?.options.find((o) => o.id === input.rarity);
  if (rarity) required.push(optPattern(rarity, lang));
  const picked = Object.entries(input.want)
    .filter(([key]) => lines.has(key))
    .map(([key, min]) => ({ key, gen: lines.get(key)!.gen, min }));
  const avoid = input.avoid
    .filter((key) => lines.has(key))
    .map((key) => tokens.term(key))
    .filter(Boolean);
  if (!required.length && !picked.length && !avoid.length) return { text: '', over: false };
  const found = buildModSearch({ required, picked, mode: input.mode }, tokens).text;
  const text = [found, avoid.length ? `"!${avoid.join('|')}"` : ''].filter(Boolean).join(' ');
  return { text, over: text.length > SEARCH_LIMIT };
}
