import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { I18n, TPipe } from '../../i18n/i18n';
import { GamePipe } from '../game-text.service';
import { PriceService } from './price.service';

const MAX_ROWS = 12;

@Component({
  selector: 'app-trade-bulk',
  imports: [TPipe, GamePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './trade-bulk.component.html',
  styleUrl: './trade-bulk.component.scss',
})
export class TradeBulkComponent {
  private i18n = inject(I18n);
  protected svc = inject(PriceService);

  // '' = the one of the cheapest offer.
  protected readonly bulkSel = signal('');

  protected readonly bulkChips = computed(() => {
    const chips: { id: string; text: string; image: string; count: number }[] = [];
    for (const r of this.svc.bulk()) {
      const c = chips.find((x) => x.id === r.have);
      if (c) c.count++;
      else chips.push({ id: r.have, text: r.haveText, image: r.image, count: 1 });
    }
    return chips;
  });

  protected readonly bulkHave = computed(() => {
    const chips = this.bulkChips();
    const sel = this.bulkSel();
    return chips.some((c) => c.id === sel) ? sel : (chips[0]?.id ?? '');
  });

  protected readonly bulkRows = computed(() =>
    this.svc
      .bulk()
      .filter((r) => r.have === this.bulkHave())
      .slice(0, MAX_ROWS),
  );

  protected statusTitle(status: 'online' | 'afk' | 'offline'): string {
    return this.i18n.t('price.status.' + status);
  }

  protected rate(n: number): string {
    return this.svc.num(n);
  }
}
