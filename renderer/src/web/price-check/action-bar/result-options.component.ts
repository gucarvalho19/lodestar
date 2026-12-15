import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { TPipe } from '../../i18n/i18n';
import { CURRENCY_OPTIONS, LISTED_OPTIONS, type Listing } from '../filters/interfaces';
import { PriceCheckState } from '../price-check.state';

@Component({
  selector: 'app-result-options',
  imports: [TPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './result-options.component.html',
  styleUrl: './result-options.component.scss',
})
export class ResultOptionsComponent {
  protected state = inject(PriceCheckState);

  protected readonly listings: Listing[] = ['securable', 'available', 'online', 'any'];
  protected readonly listedOptions = LISTED_OPTIONS;
  protected readonly currencyOptions = CURRENCY_OPTIONS;

  protected toggleDd(which: 'listing' | 'listed' | 'currency'): void {
    this.state.dd.set(this.state.dd() === which ? '' : which);
  }
}
