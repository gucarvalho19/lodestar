// No request is made here: the site reads the query from the URL. Tests: npm run test:tablets.
import { TRADE_SEARCH_BASE, flipWords, statKey } from '../map-check/waystone-trade';
import type { PriceCurrency, TradeStatGroup, WaystoneRarity } from '../map-check/waystone-trade';

// Same id the price check uses for the Tablet item class (CLASS_TO_CATEGORY).
export const TABLET_CATEGORY = 'map.tablet';

type TabletListingStatus = 'securable' | 'available' | 'online' | 'any';

// neg: the site keeps the opposite wording ("reduced" as negative "increased").
interface TabletStat {
  id: string;
  neg: boolean;
}

interface TabletWant {
  stats: TabletStat[];
  min?: number;
}

export interface TabletTradeOptions {
  type?: string;
  rarity?: WaystoneRarity;
  want?: TabletWant[];
  wantMode?: 'all' | 'any';
  avoid?: TabletStat[];
  price?: { currency: PriceCurrency; min?: number; max?: number };
  status?: TabletListingStatus;
}

type StatFilter = { id: string; value?: { min?: number; max?: number } };
type StatGroup = { type: 'and' | 'not' | 'count'; value?: { min: number }; filters: StatFilter[] };

const positive = (n: number | undefined): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0;

function statFilter(s: TabletStat, min?: number): StatFilter {
  if (!positive(min)) return { id: s.id };
  return { id: s.id, value: s.neg ? { max: -min } : { min } };
}

function uniqueStats(list: TabletStat[]): TabletStat[] {
  const seen = new Set<string>();
  return list.filter((s) => s.id && !seen.has(s.id) && !!seen.add(s.id));
}

export function buildTabletTradeQuery(o: TabletTradeOptions = {}): Record<string, unknown> {
  const filters: Record<string, unknown> = {};
  const typeFilters: Record<string, unknown> = { category: { option: TABLET_CATEGORY } };
  if (o.rarity && o.rarity !== 'any') typeFilters['rarity'] = { option: o.rarity };
  filters['type_filters'] = { disabled: false, filters: typeFilters };

  if (o.price && (positive(o.price.min) || positive(o.price.max))) {
    const price: Record<string, unknown> = { option: o.price.currency };
    if (positive(o.price.min)) price['min'] = o.price.min;
    if (positive(o.price.max)) price['max'] = o.price.max;
    filters['trade_filters'] = { filters: { price } };
  }

  const stats: StatGroup[] = [];
  const want = (o.want ?? []).map((w) => ({ min: w.min, stats: uniqueStats(w.stats) })).filter((w) => w.stats.length);
  if (want.length && o.wantMode === 'all') {
    // A modifier the site lists under two ids needs its own "one of these" group.
    const single = want.filter((w) => w.stats.length === 1).map((w) => statFilter(w.stats[0], w.min));
    if (single.length) stats.push({ type: 'and', filters: single });
    for (const w of want.filter((x) => x.stats.length > 1)) stats.push({ type: 'count', value: { min: 1 }, filters: w.stats.map((s) => statFilter(s, w.min)) });
  } else if (want.length) {
    const seen = new Set<string>();
    const f = want.flatMap((w) => w.stats.map((s) => statFilter(s, w.min))).filter((x) => !seen.has(x.id) && !!seen.add(x.id));
    stats.push({ type: 'count', value: { min: 1 }, filters: f });
  }
  const avoid = uniqueStats(o.avoid ?? []);
  if (avoid.length) stats.push({ type: 'not', filters: avoid.map((s) => ({ id: s.id })) });

  const query: Record<string, unknown> = { status: { option: o.status ?? 'securable' } };
  if (o.type?.trim()) query['type'] = o.type.trim();
  query['filters'] = filters;
  if (stats.length) query['stats'] = stats;
  return { query, sort: { price: 'asc' } };
}

export function buildTabletTradeUrl(league: string, o: TabletTradeOptions = {}): string {
  const q = JSON.stringify(buildTabletTradeQuery(o));
  return TRADE_SEARCH_BASE + encodeURIComponent(league.trim() || 'Standard') + '?q=' + encodeURIComponent(q);
}

const flip = (key: string): string => flipWords(key).replace(/\b(slower|faster)\b/g, (w) => (w === 'slower' ? 'faster' : 'slower'));

const singular = (w: string): string => w.replace(/ies$/, 'y').replace(/(ss|x)es$/, '$1').replace(/([^s])s$/, '$1');

// The site words numeric stats in the singular ("an additional Shrine", "for 1 second") and adds notes in brackets.
export function looseKey(text: string): string {
  return text
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[+-]?(?:\d+(?:\.\d+)?|#)%?/g, ' ')
    .replace(/\b(an?)\b/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map(singular)
    .join(' ');
}

export interface TabletModDef {
  key: string;
  // The game wording first, then the other wordings of the same stat.
  texts: string[];
}

export interface TabletStatMatch {
  ids: Map<string, TabletStat[]>;
  missing: { id: string; text: string }[];
}

function addTo(map: Map<string, string[]>, key: string, id: string): void {
  const list = map.get(key);
  if (!list) map.set(key, [id]);
  else if (!list.includes(id)) list.push(id);
}

// Exact text first (or its opposite wording), then the looser singular form; every id the site shows with that text counts.
export function matchTabletStats(defs: TabletModDef[], groups: TradeStatGroup[]): TabletStatMatch {
  const explicit = groups.find((g) => g.id === 'explicit')?.entries ?? [];
  const byKey = new Map<string, string[]>();
  const byLoose = new Map<string, string[]>();
  for (const e of explicit) {
    addTo(byKey, statKey(e.text), e.id);
    addTo(byLoose, looseKey(e.text), e.id);
  }
  const ids = new Map<string, TabletStat[]>();
  const missing: { id: string; text: string }[] = [];
  for (const d of defs) {
    const found: TabletStat[] = [];
    for (const t of d.texts) {
      const k = statKey(t);
      for (const id of byKey.get(k) ?? []) found.push({ id, neg: false });
      if (!byKey.has(k) && flip(k) !== k) for (const id of byKey.get(flip(k)) ?? []) found.push({ id, neg: true });
    }
    if (!found.length) for (const t of d.texts) for (const id of byLoose.get(looseKey(t)) ?? []) found.push({ id, neg: false });
    const list = uniqueStats(found);
    if (list.length) ids.set(d.key, list);
    else missing.push({ id: d.key, text: d.texts[0] ?? d.key });
  }
  return { ids, missing };
}
