import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { TPipe } from '../../i18n/i18n';
import { GamePipe } from '../game-text.service';
import { ClickOutsideDirective } from '../../ui/click-outside.directive';
import { PriceCheckState } from '../price-check.state';
import { PriceDataService } from '../trade/price-data.service';
import { PriceService } from '../trade/price.service';
import { CATALYSTS, canCatalyst } from './price-catalyst';

@Component({
  selector: 'app-catalyst-editor',
  imports: [TPipe, GamePipe, ClickOutsideDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './catalyst-editor.component.html',
  styleUrl: './catalyst-editor.component.scss',
})
export class CatalystEditorComponent {
  protected state = inject(PriceCheckState);
  protected svc = inject(PriceService);
  private data = inject(PriceDataService);

  protected readonly canCat = computed(() => {
    const it = this.state.item();
    const p = this.state.plan();
    return !!it && !!p && p.mode === 'search' && canCatalyst(it);
  });

  protected readonly catRows = computed(() => {
    const jewel = this.state.item()?.itemClass === 'Jewels';
    const sel = this.state.catSel();
    return CATALYSTS.map((c) => {
      const tradeId = jewel ? c.refined : c.normal;
      const entry = this.data.currency(tradeId);
      return { id: c.id, name: entry?.text ?? tradeId, icon: entry?.image ?? '', tags: c.tags.join(', '), unit: this.state.catPrices().get(tradeId) ?? null, on: sel?.id === c.id };
    });
  });

  protected readonly catCost = computed(() => {
    const sel = this.state.catSel();
    const row = sel ? this.catRows().find((r) => r.id === sel.id) : null;
    return row && row.unit !== null && sel ? row.unit * sel.amount : null;
  });

  protected async toggleCat(): Promise<void> {
    this.state.catOpen.set(!this.state.catOpen());
    if (this.state.catOpen()) await this.state.loadCatPrices();
  }
}
