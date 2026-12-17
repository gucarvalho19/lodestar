import { Injectable, computed, effect, inject, signal } from '@angular/core';
import { bridge } from '../background/bridge';
import { ConfigService } from '../background/config.service';
import { DataService } from '../background/data.service';
import { tradeSiteUrl } from '../background/trade-site';
import { DEFAULT_PRICE_CURRENCY, PriceCurrency, TradeStatGroup, WaystoneRarity } from '../map-check/waystone-trade';
import { WaystoneTradeService } from '../map-check/waystone-trade.service';
import { RegexBase, StatLine, statLines } from './mod-regex';
import { ModRegexStore } from './mod-regex.store';
import { buildTabletRegex } from './tablet-regex';
import { TabletStatMatch, TabletTradeOptions, buildTabletTradeUrl, matchTabletStats } from './tablet-trade';

export interface TabletTradeFilters {
  // English base name ("Abyss Tablet"); empty = any tablet.
  type: string;
  rarity: WaystoneRarity;
  mode: 'any' | 'all';
  // Mod key → minimum (0 = no minimum) for wanted mods.
  want: Record<string, number>;
  avoid: string[];
  priceCurrency: PriceCurrency;
  priceMin: number;
  priceMax: number;
}

const DEFAULT_FILTERS: TabletTradeFilters = {
  type: '',
  rarity: 'any',
  mode: 'any',
  want: {},
  avoid: [],
  priceCurrency: DEFAULT_PRICE_CURRENCY,
  priceMin: 0,
  priceMax: 0,
};

const FILTERS_KEY = 'gde.tablettrade.v1';
const MAX_MIN = 9999;

export interface TabletTradeResult {
  url: string;
  league: string;
}

// League, currencies and the site data come from the same place the Maps trade search uses.
@Injectable({ providedIn: 'root' })
export class TabletTradeService {
  private cfg = inject(ConfigService);
  private data = inject(DataService);
  private store = inject(ModRegexStore);
  readonly site = inject(WaystoneTradeService);

  readonly filters = signal<TabletTradeFilters>(this.loadFilters());
  private readonly stats = signal<TradeStatGroup[] | null>(null);
  private loading: Promise<string | null> | null = null;
  private logged = false;

  readonly file = computed(() => this.store.data('tablet'));
  readonly bases = computed<RegexBase[]>(() => this.file()?.bases ?? []);
  readonly lines = computed<StatLine[]>(() => {
    const d = this.file();
    return d ? statLines(d) : [];
  });

  readonly match = computed<TabletStatMatch | null>(() => {
    const stats = this.stats();
    const lines = this.lines();
    if (!stats || !lines.length) return null;
    return matchTabletStats(
      lines.map((l) => ({ key: l.key, texts: [l.en, ...l.alt.map((a) => a.en)] })),
      stats,
    );
  });

  constructor() {
    // Never silent: modifiers with no id go to debug.log (and show as a warning on screen).
    effect(() => {
      const m = this.match();
      if (!m || this.logged) return;
      this.logged = true;
      if (m.missing.length) bridge.price.logUnmatched(m.missing.map((x) => ({ id: 'tablet', text: x.text })));
    });
  }

  patchFilters(p: Partial<TabletTradeFilters>): void {
    this.filters.update((f) => ({ ...f, ...p }));
    try {
      localStorage.setItem(FILTERS_KEY, JSON.stringify(this.filters()));
    } catch {
      /* just not remembered */
    }
  }

  // Off → wanted → avoided → off.
  cycleMod(key: string): void {
    const f = this.filters();
    const want = { ...f.want };
    if (key in want) {
      delete want[key];
      this.patchFilters({ want, avoid: [...f.avoid.filter((k) => k !== key), key] });
    } else if (f.avoid.includes(key)) {
      this.patchFilters({ avoid: f.avoid.filter((k) => k !== key) });
    } else {
      this.patchFilters({ want: { ...want, [key]: 0 } });
    }
  }

  setMin(key: string, min: number): void {
    const f = this.filters();
    if (!(key in f.want)) return;
    this.patchFilters({ want: { ...f.want, [key]: Math.max(0, Math.min(MAX_MIN, Math.floor(min) || 0)) } });
  }

  removeMod(key: string): void {
    const f = this.filters();
    const want = { ...f.want };
    delete want[key];
    this.patchFilters({ want, avoid: f.avoid.filter((k) => k !== key) });
  }

  clearMods(): void {
    this.patchFilters({ want: {}, avoid: [] });
  }

  // Mods that can roll on the chosen type (all of them when any type).
  readonly possible = computed(() => {
    const type = this.filters().type;
    const sub = this.bases().find((b) => b.en === type)?.sub;
    return this.lines().filter((l) => !sub || !l.subs.length || l.subs.includes(sub));
  });

  // Same tablets as the trade search, for the stash search box at the seller.
  readonly regex = computed(() => {
    const d = this.file();
    if (!d) return { text: '', over: false, cut: [] };
    const f = this.filters();
    const possible = new Set(this.possible().map((l) => l.key));
    const want = Object.fromEntries(Object.entries(f.want).filter(([k]) => possible.has(k)));
    return buildTabletRegex({ type: f.type, rarity: f.rarity, mode: f.mode, want, avoid: f.avoid.filter((k) => possible.has(k)) }, d, this.data.namesMode());
  });

  load(): Promise<string | null> {
    if (this.stats() && this.site.leagues().length) return Promise.resolve(null);
    this.loading ??= this.doLoad().finally(() => (this.loading = null));
    return this.loading;
  }

  private async doLoad(): Promise<string | null> {
    const [err, d] = await Promise.all([this.site.load(), this.stats() ? null : bridge.price.data()]);
    if (d) {
      if (!d.ok) return d.error;
      this.stats.set(d.data.stats as TradeStatGroup[]);
    }
    return err;
  }

  // Reactive: reads only signals. Mods of another tablet type are left out.
  options(f: TabletTradeFilters): { opts: TabletTradeOptions; skipped: string[] } {
    const match = this.match();
    const possible = new Set(this.possible().map((l) => l.key));
    const base = this.bases().find((b) => b.en === f.type);
    const skipped: string[] = [];
    const want = Object.entries(f.want)
      .filter(([key]) => possible.has(key))
      .flatMap(([key, min]) => {
        const stats = match?.ids.get(key);
        if (!stats) {
          if (match) skipped.push(key);
          return [];
        }
        return [{ stats, min }];
      });
    const avoid = f.avoid
      .filter((key) => possible.has(key))
      .flatMap((key) => {
        const stats = match?.ids.get(key);
        if (!stats && match) skipped.push(key);
        return stats ?? [];
      });
    const opts: TabletTradeOptions = {
      // The Brazilian site takes the type in Portuguese.
      type: base ? (this.data.namesMode() === 'pt' ? base.pt : base.en) : '',
      rarity: f.rarity,
      want,
      wantMode: f.mode,
      avoid,
      price: { currency: f.priceCurrency, min: f.priceMin, max: f.priceMax },
      status: this.cfg.config().price.listing,
    };
    return { opts, skipped };
  }

  async open(): Promise<TabletTradeResult | { error: string }> {
    const err = await this.load();
    if (err && !this.stats()) return { error: err };
    const { opts } = this.options(this.filters());
    const league = this.site.league();
    const url = tradeSiteUrl(buildTabletTradeUrl(league, opts), this.data.namesMode());
    await bridge.files.openExternal(url);
    return { url, league };
  }

  // An old or hand-edited value falls back to the default.
  private loadFilters(): TabletTradeFilters {
    let raw: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(localStorage.getItem(FILTERS_KEY) ?? '{}');
      raw = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
    } catch {
      return DEFAULT_FILTERS;
    }
    const d = DEFAULT_FILTERS;
    const num = (v: unknown, max: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(0, v)) : 0);
    const want: Record<string, number> = {};
    if (raw['want'] && typeof raw['want'] === 'object') {
      for (const [k, v] of Object.entries(raw['want'] as Record<string, unknown>)) want[k] = Math.floor(num(v, MAX_MIN));
    }
    const avoid = Array.isArray(raw['avoid']) ? raw['avoid'].filter((k): k is string => typeof k === 'string' && !(k in want)) : [];
    return {
      type: typeof raw['type'] === 'string' ? raw['type'] : d.type,
      rarity: (['any', 'normal', 'magic', 'rare'] as const).find((r) => r === raw['rarity']) ?? d.rarity,
      mode: raw['mode'] === 'all' ? 'all' : 'any',
      want,
      avoid,
      priceCurrency: typeof raw['priceCurrency'] === 'string' && raw['priceCurrency'] ? raw['priceCurrency'] : d.priceCurrency,
      priceMin: num(raw['priceMin'], Number.MAX_SAFE_INTEGER),
      priceMax: num(raw['priceMax'], Number.MAX_SAFE_INTEGER),
    };
  }
}
