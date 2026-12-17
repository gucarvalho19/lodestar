// Stash search for the same tablets the trade search asks for, so the player can paste it in the seller's tab. Tests: npm run test:tablet-regex.
import { type ModLang, type RegexModData, modTokens, numberAtLeast, statLines } from './mod-regex';
import { SEARCH_LIMIT } from './regex';
import { VENDOR_GROUPS, optPattern } from './vendor-regex';

export interface TabletRegexInput {
  type: string;
  rarity: 'any' | 'normal' | 'magic' | 'rare';
  mode: 'any' | 'all';
  want: Record<string, number>;
  avoid: string[];
}

export interface TabletRegexData extends RegexModData {
  // Rare names: English "<first> <second>", Portuguese second + first (the space, when any, comes with the first word).
  names?: Record<ModLang, { first: string[]; second: string[] }>;
}

export interface TabletSearch {
  text: string;
  over: boolean;
  // Keys left out because the search would pass the game limit.
  cut: string[];
}

const rareNames = (data: TabletRegexData, lang: ModLang): string[] => {
  const n = data.names?.[lang];
  if (!n) return [];
  return lang === 'pt' ? n.second.flatMap((s) => n.first.map((f) => s + f)) : n.first.flatMap((f) => n.second.map((s) => `${f} ${s}`));
};

/** Integers >= n with plain "\d" (no "{n,}"): any digits of a longer number that match are still >= n. */
export function tabletAtLeast(n: number): string {
  const s = String(Math.max(1, Math.floor(n)));
  const d = '\\d';
  if (s === '1') return '([1-9]|\\d\\d)';
  if (/^10*$/.test(s)) return d.repeat(s.length);
  // Trailing zeros only add "\d": 50 is "[5-9]\d".
  const head = s.replace(/0+$/, '');
  const zeros = d.repeat(s.length - head.length);
  const range = (a: number) => (a === 9 ? '9' : a === 8 ? '[89]' : `[${a}-9]`);
  const parts = [head.slice(0, -1) + range(Number(head.at(-1))) + zeros];
  for (let i = head.length - 2; i >= 0; i--) {
    const next = Number(head[i]) + 1;
    if (next <= 9) parts.push(head.slice(0, i) + range(next) + d.repeat(head.length - 1 - i) + zeros);
  }
  parts.push(d.repeat(s.length + 1));
  return `(${parts.join('|')})`;
}

export function buildTabletRegex(input: TabletRegexInput, data: TabletRegexData, lang: ModLang): TabletSearch {
  const full: RegexModData = { ...data, extra: { ...data.extra, [lang]: [...data.extra[lang], ...rareNames(data, lang)] } };
  const sub = data.bases.find((b) => b.en === input.type)?.sub;
  // With a type in the search, mod tokens only need to differ from that type's lines, so they come out shorter.
  const scoped: RegexModData = sub ? { ...full, mods: data.mods.filter((m) => !m.subs.length || m.subs.includes(sub)) } : full;
  const tokens = modTokens(scoped, lang);
  const known = new Set(statLines(scoped).map((l) => l.key));
  const required: string[] = [];
  if (sub) required.push(modTokens(full, lang).base(input.type));
  const rarity = VENDOR_GROUPS.find((g) => g.id === 'rarity')?.options.find((o) => o.id === input.rarity);
  if (rarity) required.push(optPattern(rarity, lang));
  const term = (key: string, min: number) =>
    min > 1 ? tokens.term(key, min).split(numberAtLeast(min)).join(tabletAtLeast(min)) : tokens.term(key);
  // A mod with no search left is reported with the cut ones, so an avoided mod never goes missing quietly.
  const noToken: string[] = [];
  const keep = (x: { key: string; t: string }) => !!x.t || (noToken.push(x.key), false);
  const want = Object.entries(input.want)
    .filter(([key]) => known.has(key))
    .map(([key, min]) => ({ key, t: term(key, min) }))
    .filter(keep);
  const avoid = input.avoid
    .filter((key) => known.has(key))
    .map((key) => ({ key, t: tokens.term(key) }))
    .filter(keep);
  if (!required.length && !want.length && !avoid.length) return { text: '', over: false, cut: noToken };

  const compose = (w: string[], a: string[]) =>
    [...required, ...(input.mode === 'all' ? w : w.length ? [w.join('|')] : []), ...(a.length ? ['!' + a.join('|')] : [])]
      .map((t) => `"${t}"`)
      .join(' ');
  const cut: string[] = [...noToken];
  const wanted: string[] = [];
  const avoided: string[] = [];
  // What the player wants goes in first; whatever would pass the limit is left out and reported.
  for (const w of want) {
    if (compose([...wanted, w.t], []).length > SEARCH_LIMIT) cut.push(w.key);
    else wanted.push(w.t);
  }
  for (const a of avoid) {
    if (compose(wanted, [...avoided, a.t]).length > SEARCH_LIMIT) cut.push(a.key);
    else avoided.push(a.t);
  }
  const text = compose(wanted, avoided);
  return { text, over: text.length > SEARCH_LIMIT, cut };
}
