import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { TPipe } from '../../i18n/i18n';
import { PriceCheckState } from '../price-check.state';
import { PriceService } from '../trade/price.service';

@Component({
  selector: 'app-price-estimate',
  imports: [TPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './price-estimate.component.html',
  styleUrl: './price-estimate.component.scss',
})
export class PriceEstimateComponent {
  private state = inject(PriceCheckState);
  protected svc = inject(PriceService);

  // Computed only from listings the site already returned; no item data goes to third parties.
  private readonly rare = computed(() => {
    const p = this.state.plan();
    return !!p && p.mode === 'search' && p.rarity === 'Rare' && !p.unique;
  });
  // The box shows "loading" while the first search runs, so the window does not grow when the price arrives.
  protected readonly loading = computed(() => this.rare() && this.svc.busy() && !this.svc.listings().length);

  protected readonly estimate = computed(() => {
    if (!this.rare()) return null;
    const divs = this.svc
      .listings()
      .slice(0, 10)
      .map((r) => r.div)
      .filter((d): d is number => d !== null)
      .sort((a, b) => a - b);
    if (divs.length < 2) return null;
    const mid = divs[Math.floor(divs.length / 2)];
    const total = this.svc.total();
    return { low: divs[0], mid, high: divs[divs.length - 1], n: divs.length, level: total >= 20 && divs.length >= 8 ? 'high' : total >= 5 ? 'mid' : 'low' };
  });
}
