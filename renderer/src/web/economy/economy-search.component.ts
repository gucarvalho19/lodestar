import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TPipe } from '../i18n/i18n';
import { EconomyState } from './economy.state';

@Component({
  selector: 'app-economy-search',
  host: { style: 'display: contents' },
  imports: [TPipe, FormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './economy-search.component.html',
  styleUrl: './economy-search.component.scss',
})
export class EconomySearchComponent {
  protected readonly state = inject(EconomyState);

  protected async onFilter(v: string): Promise<void> {
    this.state.filter.set(v);
    await this.state.loadAllForSearch();
  }
}
