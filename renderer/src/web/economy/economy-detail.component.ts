// Details of the picked item: prices and 7 day chart.
import { ChangeDetectionStrategy, Component, Input, computed, inject } from '@angular/core';
import { bridge } from '../background/bridge';
import { I18n, TPipe } from '../i18n/i18n';
import { IconComponent } from '../ui/icon.component';
import { EconomyCxDetailComponent } from './economy-cx-detail.component';
import { EconomyState, KINDS, Row } from './economy.state';

@Component({
  selector: 'app-economy-detail',
  host: { style: 'display: contents' },
  imports: [TPipe, IconComponent, EconomyCxDetailComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './economy-detail.component.html',
  styleUrls: ['./shared.scss', './economy-detail.component.scss'],
})
export class EconomyDetailComponent {
  private i18n = inject(I18n);
  protected readonly state = inject(EconomyState);
  @Input({ required: true }) d!: Row;

  /** Chart of the details panel. */
  protected readonly chart = computed(() => {
    const r = this.state.detail();
    if (!r || r.series.length < 2) return null;
    const W = 520;
    const H = 190;
    const padL = 8;
    const padR = 54;
    const padT = 12;
    const padB = 8;
    const lo = Math.min(...r.series);
    const hi = Math.max(...r.series);
    const span = hi - lo || hi * 0.02 || 1;
    const min = lo - span * 0.15;
    const max = hi + span * 0.15;
    const x = (i: number) => padL + (i / (r.series.length - 1)) * (W - padL - padR);
    const y = (v: number) => padT + (1 - (v - min) / (max - min)) * (H - padT - padB);
    const pts = r.series.map((v, i) => [x(i), y(v)] as const);
    const line = pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' ');
    const area = `${line} L${pts[pts.length - 1][0].toFixed(1)} ${H - padB} L${pts[0][0].toFixed(1)} ${H - padB} Z`;
    const grid = [0, 1, 2, 3].map((g) => {
      const v = max - ((max - min) * g) / 3;
      return { y: y(v), label: this.state.fmt(v) };
    });
    const days = r.series.map((_, i) => {
      const d = new Date();
      d.setDate(d.getDate() - (r.series.length - 1 - i));
      return d.toLocaleDateString(this.i18n.locale(), { day: '2-digit', month: 'short' }).replace('.', '');
    });
    const labelIdx = [0, Math.floor((r.series.length - 1) / 2), r.series.length - 1];
    return { W, H, line, area, grid, last: pts[pts.length - 1], labels: labelIdx.map((i) => ({ x: x(i), text: days[i] })), up: (r.change ?? 0) >= 0 };
  });

  protected openNinja(r: Row): void {
    const slug = KINDS.find((k) => k.id === r.kind)?.slug ?? 'currency';
    let lg = this.state.league().toLowerCase();
    const hc = lg.startsWith('hc ');
    lg = lg.replace(/^hc /, '').replace(/[^a-z0-9]/g, '') + (hc ? 'hc' : '');
    void bridge.files.openExternal(`https://poe.ninja/poe2/economy/${lg}/${slug}/${r.detailsId}`);
  }
}
