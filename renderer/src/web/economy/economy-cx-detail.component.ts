// Official exchange of GGG in the details panel: price of the last closed hour, volume, stock, range of the hour and trend.
import { ChangeDetectionStrategy, Component, Input, computed, inject, signal } from '@angular/core';
import { TPipe } from '../i18n/i18n';
import { EconomyCxState } from './economy-cx.state';
import { EconomyState, Row } from './economy.state';

@Component({
  selector: 'app-economy-cx-detail',
  imports: [TPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './economy-cx-detail.component.html',
  styleUrls: ['./economy-cx-detail.component.scss'],
})
export class EconomyCxDetailComponent {
  protected readonly state = inject(EconomyState);
  protected readonly cx = inject(EconomyCxState);

  private readonly row = signal<Row | null>(null);
  @Input({ required: true }) set d(r: Row) {
    this.row.set(r);
  }

  protected readonly item = computed(() => {
    const r = this.row();
    return r ? this.cx.item(r.name) : null;
  });

  /** What the block shows for the open item: its data, the trend in the unit of the table and its small chart. */
  protected readonly view = computed(() => {
    const c = this.item();
    if (!c) return null;
    const series = this.cx.series(c);
    const change = this.cx.change(c);
    return { c, unit: this.cx.unit(c), spark: this.cx.spark(series, 240, 36), change, up: (change ?? 0) >= 0 };
  });
}
