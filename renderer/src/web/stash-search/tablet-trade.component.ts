import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { DataService } from '../background/data.service';
import { IconsService } from '../background/icons.service';
import { COPY_NOTE_MS, RegexCopyNote, copyTradeRegex } from '../background/trade-regex-copy';
import { I18n, TPipe } from '../i18n/i18n';
import { WaystoneRarity } from '../map-check/waystone-trade';
import { IconComponent } from '../ui/icon.component';
import { SelectComponent, SelectOption } from '../ui/select.component';
import { RegexBase, StatLine } from './mod-regex';
import { TabletTradeService } from './tablet-trade.service';

@Component({
  selector: 'app-tablet-trade',
  host: { style: 'display: contents' },
  imports: [TPipe, IconComponent, SelectComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './tablet-trade.component.html',
  styleUrls: [
    './regex-common.scss',
    '../map-check/maps-search-result.component.scss',
    '../map-check/maps-trade.component.scss',
    './tablet-trade.component.scss',
  ],
})
export class TabletTradeComponent {
  protected readonly data = inject(DataService);
  protected readonly trade = inject(TabletTradeService);
  private readonly icons = inject(IconsService);
  private readonly i18n = inject(I18n);

  protected readonly rarities: WaystoneRarity[] = ['any', 'normal', 'magic', 'rare'];
  protected readonly busy = signal(false);
  protected readonly flash = signal('');
  protected readonly copyNote = signal<RegexCopyNote>(null);
  private noteTimer: ReturnType<typeof setTimeout> | undefined;
  protected readonly modQuery = signal('');

  private readonly lang = computed<'en' | 'pt'>(() => this.data.namesMode());

  protected readonly leagueOptions = computed<SelectOption[]>(() => {
    const cur = this.trade.site.league();
    const opts = this.trade.site.leagues().map((l) => ({ value: l.id, label: l.text }));
    return opts.some((o) => o.value === cur) ? opts : [{ value: cur, label: cur }, ...opts];
  });

  protected readonly currencyOptions = computed<SelectOption[]>(() => {
    const opts = this.trade.site.currencies().map((c) => ({ value: c.id, label: this.data.gameName(c.text), image: this.trade.site.currencyImage(c) }));
    const cur = this.trade.filters().priceCurrency;
    return opts.some((o) => o.value === cur) ? opts : [{ value: cur, label: cur }, ...opts];
  });

  protected readonly groups = computed(() => {
    const q = this.modQuery().trim().toLowerCase();
    const list = this.trade
      .possible()
      .filter((l) => !q || l.en.toLowerCase().includes(q) || l.pt.toLowerCase().includes(q))
      .sort((a, b) => this.name(a).localeCompare(this.name(b), this.lang()));
    return [1, 2].map((gen) => ({ gen, list: list.filter((l) => l.gen === gen) })).filter((g) => g.list.length);
  });

  private readonly plan = computed(() => this.trade.options(this.trade.filters()));
  private readonly byKey = computed(() => new Map(this.trade.lines().map((l) => [l.key, l])));
  protected readonly skipped = computed(() => this.plan().skipped.map((k) => this.modName(k)));

  private readonly possibleKeys = computed(() => new Set(this.trade.possible().map((l) => l.key)));
  protected readonly wantItems = computed(() =>
    Object.entries(this.trade.filters().want)
      .filter(([k]) => this.possibleKeys().has(k))
      .map(([key, min]) => ({ key, label: min ? `${this.modName(key)} (${this.i18n.t('regex.mod.min')} ${min})` : this.modName(key) })),
  );
  protected readonly avoidItems = computed(() =>
    this.trade
      .filters()
      .avoid.filter((k) => this.possibleKeys().has(k))
      .map((key) => ({ key, label: this.modName(key) })),
  );
  protected readonly modCount = computed(() => this.wantItems().length + this.avoidItems().length);

  protected readonly filterLine = computed(() => {
    const f = this.trade.filters();
    const parts: string[] = [];
    const base = this.trade.bases().find((b) => b.en === f.type);
    parts.push(base ? this.name(base) : this.i18n.t('tt.anyType'));
    if (f.rarity !== 'any') parts.push(this.data.term('rarity.' + f.rarity));
    const cur = this.currencyOptions().find((c) => c.value === f.priceCurrency)?.label ?? f.priceCurrency;
    if (f.priceMin && f.priceMax) parts.push(this.i18n.t('mp.t.p.range', { min: f.priceMin, max: f.priceMax, cur }));
    else if (f.priceMax) parts.push(this.i18n.t('mp.t.p.max', { max: f.priceMax, cur }));
    else if (f.priceMin) parts.push(this.i18n.t('mp.t.p.min', { min: f.priceMin, cur }));
    return parts.join(' · ');
  });

  constructor() {
    void this.trade.load();
    void this.icons.load();
    inject(DestroyRef).onDestroy(() => clearTimeout(this.noteTimer));
  }

  protected name(o: { en: string; pt: string }): string {
    return this.lang() === 'pt' ? o.pt : o.en;
  }

  protected typeName(b: RegexBase): string {
    return this.name(b)
      .replace(/^Tábua (de |do |da )?| Tablet$/g, '')
      .replace(/^./, (c) => c.toUpperCase());
  }

  private modName(key: string): string {
    const l = this.byKey().get(key);
    return l ? this.name(l) : key;
  }

  protected state(l: StatLine): 'want' | 'avoid' | '' {
    const f = this.trade.filters();
    return l.key in f.want ? 'want' : f.avoid.includes(l.key) ? 'avoid' : '';
  }

  protected minOf(l: StatLine): number {
    return this.trade.filters().want[l.key] ?? 0;
  }

  protected setMin(key: string, value: string): void {
    this.trade.setMin(key, Number(value));
  }

  protected num(key: 'priceMin' | 'priceMax', ev: Event): void {
    const el = ev.target as HTMLInputElement;
    const v = Math.max(0, Number(el.value) || 0);
    this.trade.patchFilters({ [key]: v });
    el.value = v ? String(v) : '';
  }

  protected async open(): Promise<void> {
    this.busy.set(true);
    try {
      this.copyNote.set(await copyTradeRegex(this.trade.regex()));
      clearTimeout(this.noteTimer);
      this.noteTimer = setTimeout(() => this.copyNote.set(null), COPY_NOTE_MS);
      const r = await this.trade.open();
      this.flash.set('error' in r ? this.i18n.t('mp.t.error', { msg: r.error }) : this.i18n.t('mp.t.opened', { league: r.league }));
      setTimeout(() => this.flash.set(''), 3500);
    } finally {
      this.busy.set(false);
    }
  }
}
