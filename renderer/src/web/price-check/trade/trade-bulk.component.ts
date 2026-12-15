import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { ConfigService } from '../../background/config.service';
import { I18n, TPipe } from '../../i18n/i18n';
import { GamePipe } from '../game-text.service';
import type { BulkRow } from './price.models';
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
  private cfg = inject(ConfigService);
  private i18n = inject(I18n);
  protected svc = inject(PriceService);

  // Placeholder rows while searching: the window opens at once at about its final height.
  protected readonly skelRows = Array.from({ length: MAX_ROWS }, (_, i) => i);
  protected readonly showSeller = computed(() => this.cfg.config().price.showSeller);

  protected readonly bulkRows = computed(() =>
    this.svc
      .bulk()
      .filter((r) => r.have === this.svc.bulkHave())
      .slice(0, MAX_ROWS),
  );

  // How many whole lots the seller's stock covers.
  protected fulfil(r: BulkRow): number {
    return Math.floor(r.stock / r.lot);
  }

  protected statusTitle(status: 'online' | 'afk' | 'offline'): string {
    return this.i18n.t('price.status.' + status);
  }

  protected rate(n: number): string {
    return this.svc.num(n);
  }
}
