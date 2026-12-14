// Pure and framework free so scripts/test-anoints.mjs can run it in Node.
import { plainText } from '../background/plain-text';

// Cheapest to rarest (same order as the PoB2 recipes).
export const EMOTIONS: readonly string[] = ['Ire', 'Guilt', 'Greed', 'Paranoia', 'Envy', 'Disgust', 'Despair', 'Fear', 'Suffering', 'Isolation', 'Melancholy', 'Ferocity', 'Contempt'];

export const EMOTION_ITEMS: Readonly<Record<string, string>> = {
  Ire: 'Diluted Liquid Ire',
  Guilt: 'Diluted Liquid Guilt',
  Greed: 'Diluted Liquid Greed',
  Paranoia: 'Liquid Paranoia',
  Envy: 'Liquid Envy',
  Disgust: 'Liquid Disgust',
  Despair: 'Liquid Despair',
  Fear: 'Concentrated Liquid Fear',
  Suffering: 'Concentrated Liquid Suffering',
  Isolation: 'Concentrated Liquid Isolation',
  Melancholy: 'Potent Liquid Melancholy',
  Ferocity: 'Potent Liquid Ferocity',
  Contempt: 'Potent Liquid Contempt',
};

// Reforging only targets emotions below index 10, so the Potent ones are never made (and Ire has nothing before it).
const REFORGE_BELOW = 10;
const REFORGE_COST = 3;
export const MAX_COUNT = 99_999;
// The game's search field limit.
const SEARCH_MAX = 250;

export interface AnointData {
  id: number;
  name: string;
  stats: string[];
  recipe: string[];
}

export type Stock = Readonly<Record<string, number>>;

export interface Affordable {
  ok: boolean;
  reforges: number;
}

export interface AnointResult {
  anoint: AnointData;
  cost: number;
  reforges: number;
}

export interface KeywordFilter {
  must: readonly string[];
  any: readonly string[];
  exclude: readonly string[];
}

export const EMPTY_FILTER: KeywordFilter = { must: [], any: [], exclude: [] };

export function emotionIndex(name: string): number {
  return EMOTIONS.indexOf(name);
}

export function clampCount(value: unknown): number {
  const n = Math.floor(Number(value));
  return Number.isFinite(n) ? Math.max(0, Math.min(MAX_COUNT, n)) : 0;
}

export function normalizeStock(stock: Record<string, unknown> | null | undefined): Record<string, number> {
  return Object.fromEntries(EMOTIONS.map((e) => [e, clampCount(stock?.[e])]));
}

export function stockTotal(stock: Stock): number {
  return EMOTIONS.reduce((sum, e) => sum + clampCount(stock[e]), 0);
}

// Each emotion weighs 3^(its place), so one rarer emotion outweighs any cheaper recipe part.
export function recipeCost(recipe: readonly string[]): number {
  return recipe.reduce((sum, e) => {
    const i = emotionIndex(e);
    return i < 0 ? Number.POSITIVE_INFINITY : sum + 3 ** i;
  }, 0);
}

// A missing emotion is made from three of the one before, or from the one two places before (never deeper).
export function affordable(recipe: readonly string[], stock: Stock, reforge: boolean): Affordable {
  const left = EMOTIONS.map((e) => clampCount(stock[e]));
  const at = (i: number) => (i >= 0 ? left[i] : 0);
  let reforges = 0;
  for (const name of recipe) {
    const c = emotionIndex(name);
    if (c < 0) return { ok: false, reforges: 0 };
    if (reforge && !left[c] && c < REFORGE_BELOW) {
      let possible = true;
      while (at(c - 1) < REFORGE_COST) {
        if (at(c - 2) < REFORGE_COST) {
          possible = false;
          break;
        }
        left[c - 1] += 1;
        left[c - 2] -= REFORGE_COST;
        reforges++;
      }
      if (possible) {
        left[c] += 1;
        left[c - 1] -= REFORGE_COST;
        reforges++;
      }
    }
    if (!left[c]) return { ok: false, reforges: 0 };
    left[c] -= 1;
  }
  return { ok: true, reforges };
}

export function affordableAnoints(anoints: readonly AnointData[], stock: Stock, reforge: boolean, descending: boolean): AnointResult[] {
  const out: AnointResult[] = [];
  for (const anoint of anoints) {
    const check = affordable(anoint.recipe, stock, reforge);
    if (check.ok) out.push({ anoint, cost: recipeCost(anoint.recipe), reforges: check.reforges });
  }
  return out.sort((a, b) => (descending ? b.cost - a.cost : a.cost - b.cost) || a.anoint.name.localeCompare(b.anoint.name));
}

export function statWords(stat: string): string[] {
  return stat
    .split(/\s+/)
    .map((w) => w.replace(/^[^A-Za-z]+|[^A-Za-z]+$/g, ''))
    .filter((w) => /^[A-Z]/.test(w));
}

const startsWithCi = (word: string, prefix: string) => word.slice(0, prefix.length).toLowerCase() === prefix.toLowerCase();

function countIn(text: string, needle: string): number {
  let n = 0;
  for (let at = text.indexOf(needle); at >= 0; at = text.indexOf(needle, at + 1)) n++;
  return n;
}

// Words that start with another are folded into the shorter ("Minions" -> "Minion"; hyphenated words kept), counted case sensitive.
export function buildDictionary(anoints: readonly AnointData[]): Map<string, number> {
  const words = new Set<string>();
  for (const a of anoints) for (const s of a.stats) for (const w of statWords(s)) words.add(w);
  const keys = new Set(words);
  for (const longer of words) {
    if (longer.includes('-')) continue;
    for (const shorter of words) if (shorter !== longer && startsWithCi(longer, shorter)) keys.delete(longer);
  }
  const dict = new Map<string, number>();
  for (const key of keys) {
    let count = 0;
    for (const a of anoints) for (const s of a.stats) count += countIn(s, key);
    dict.set(key, count);
  }
  return dict;
}

export function keywordOf(word: string, dict: ReadonlyMap<string, number>): string {
  if (dict.has(word)) return word;
  for (const key of dict.keys()) if (startsWithCi(word, key)) return key;
  return '';
}

const hasWord = (stats: readonly string[], word: string) => stats.some((s) => s.includes(word));

// Case-sensitive substring match.
export function matchesKeywords(stats: readonly string[], filter: KeywordFilter): boolean {
  if (!filter.must.every((w) => hasWord(stats, w))) return false;
  if (filter.any.length && !filter.any.some((w) => hasWord(stats, w))) return false;
  return !filter.exclude.some((w) => hasWord(stats, w));
}

export function matchesText(name: string, stats: readonly string[], query: string): boolean {
  const words = plainText(query).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = plainText([name, ...stats].join('\n'));
  return words.every((w) => hay.includes(w));
}

export interface KeywordChip {
  word: string;
  count: number;
}

// Rare words (in 2 stats or fewer) only show once a keyword is chosen; a chosen "must" adds its two-word groups.
export function keywordChips(stats: readonly (readonly string[])[], dict: ReadonlyMap<string, number>, filter: KeywordFilter): KeywordChip[] {
  const chosen = [...filter.must, ...filter.any, ...filter.exclude];
  const anyChosen = chosen.length > 0;
  const counts = new Map<string, number>();
  const add = (w: string) => counts.set(w, (counts.get(w) ?? 0) + 1);
  for (const lines of stats) {
    for (const line of lines) {
      const words = statWords(line);
      for (let i = 0; i < words.length; i++) {
        const word = words[i];
        const next = words[i + 1];
        const joined = next && line.includes(`${word} ${next}`);
        if (joined && (filter.must.includes(word) || filter.must.includes(next))) {
          add(`${word} ${next}`);
          i++;
          continue;
        }
        const key = keywordOf(word, dict);
        if (key && (anyChosen || (dict.get(key) ?? 0) > 2)) add(key);
      }
    }
  }
  return [...counts.entries()]
    .filter(([w]) => !chosen.some((c) => c.includes(w)))
    .map(([word, count]) => ({ word, count }))
    .sort((a, b) => b.count - a.count || a.word.localeCompare(b.word));
}

// Spaces become '.' because the game splits the search at spaces; empty when it does not fit.
export function anointSearch(name: string): string {
  const body = name
    .trim()
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    .replace(/\s+/g, '.');
  const text = body ? `^(${body})$` : '';
  return text.length <= SEARCH_MAX ? text : '';
}
