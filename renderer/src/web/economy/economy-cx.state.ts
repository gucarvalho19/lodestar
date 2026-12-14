// Official Currency Exchange of GGG in the Economy tab, next to poe.ninja: prices of the last closed hour of the game's own
// exchange. Asked to the main process when the tab picks a league or the player presses refresh; never on a timer.
import { Injectable, effect, inject, signal, untracked } from '@angular/core';
import type { CxItem, CxLeague } from '../../../../ipc/types';
import { bridge } from '../background/bridge';
import { I18n } from '../i18n/i18n';
import { EconomyState } from './economy.state';

const DIVINE = 'divine orb';

@Injectable()
export class EconomyCxState {
  private eco = inject(EconomyState);
  private i18n = inject(I18n);

  readonly data = signal<CxLeague | null>(null);
  readonly loading = signal(false);
  readonly error = signal('');

  constructor() {
    // Opening the tab and changing league both set the league.
    effect(() => {
      const league = this.eco.league();
      if (league) untracked(() => void this.load(league));
    });
  }

  async load(league: string, force = false): Promise<void> {
    if (this.data()?.league !== league) this.data.set(null);
    this.loading.set(true);
    this.error.set('');
    const r = await bridge.cx.get(league, force);
    if (league !== this.eco.league()) return; // another league was picked meanwhile: its answer is the one that counts
    this.loading.set(false);
    if (r.ok) this.data.set(r.data);
    else this.error.set(r.error);
  }

  /** Refresh button: only closed hours not downloaded yet go to the network. */
  refresh(): void {
    const league = this.eco.league();
    if (league) void this.load(league, true);
  }

  /** Official exchange data of an item, by its English name (the poe.ninja name). */
  item(name: string): CxItem | null {
    const d = this.data();
    return d?.found ? (d.items[name.toLowerCase()] ?? null) : null;
  }

  /** Shown in Exalted up to 1 Divine (Divine itself included, otherwise it would read "1"), in Divine above. */
  unit(it: CxItem): 'div' | 'ex' {
    return it.ex !== null && it.div <= 1 ? 'ex' : 'div';
  }

  shown(it: CxItem): number {
    return this.unit(it) === 'ex' ? (it.ex as number) : it.div;
  }

  /** Series in the unit shown (null = no trades that hour). */
  series(it: CxItem): (number | null)[] {
    if (this.unit(it) === 'div') return it.series;
    const ex = this.data()?.exValue ?? [];
    return it.series.map((v, i) => (v === null || !ex[i] ? null : v / (ex[i] as number)));
  }

  /** Change between the first and the last hour with trades, in the unit shown (null with fewer than two). */
  change(it: CxItem): number | null {
    const s = this.series(it).filter((v): v is number => v !== null && v > 0);
    return s.length >= 2 ? (s[s.length - 1] / s[0] - 1) * 100 : null;
  }

  isDivine(it: CxItem): boolean {
    return it.name.toLowerCase() === DIVINE;
  }

  /** End of the hour that starts at `hour` (unix s), local time; with the date when it is not today. */
  until(hour: number): string {
    const d = new Date((hour + 3600) * 1000);
    const loc = this.i18n.locale();
    const time = d.toLocaleTimeString(loc, { hour: '2-digit', minute: '2-digit' });
    return d.toDateString() === new Date().toDateString() ? time : `${d.toLocaleDateString(loc, { day: '2-digit', month: 'short' }).replace('.', '')} ${time}`;
  }

  int(n: number): string {
    return Math.round(n).toLocaleString(this.i18n.locale());
  }

  /** Path of a small line chart (w x h) of a series with gaps; '' with fewer than two points. */
  spark(values: (number | null)[], w: number, h: number): string {
    const pts = values.map((v, i) => [i, v] as const).filter((p): p is readonly [number, number] => p[1] !== null);
    if (pts.length < 2) return '';
    const vals = pts.map((p) => p[1]);
    const lo = Math.min(...vals);
    const hi = Math.max(...vals);
    const span = hi - lo || 1;
    const last = values.length - 1 || 1;
    return pts.map(([i, v], k) => `${k ? 'L' : 'M'}${((i / last) * (w - 2) + 1).toFixed(1)} ${(h - 1 - ((v - lo) / span) * (h - 2)).toFixed(1)}`).join(' ');
  }
}
