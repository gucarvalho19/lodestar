import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DataService } from '../background/data.service';
import { TPipe } from '../i18n/i18n';
import { IconComponent } from '../ui/icon.component';
import { SelectComponent, SelectOption } from '../ui/select.component';
import { EconomyState } from './economy.state';

@Component({
  selector: 'app-economy-converter',
  host: { style: 'display: contents' },
  imports: [TPipe, FormsModule, IconComponent, SelectComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './economy-converter.component.html',
  styleUrls: ['./shared.scss', './economy-converter.component.scss'],
})
export class EconomyConverterComponent {
  private game = inject(DataService);
  protected readonly state = inject(EconomyState);

  protected readonly convChoices = computed<SelectOption[]>(() => this.state.currencyRows().map((r) => ({ value: r.id, label: this.game.gameName(r.name) })));

  protected readonly convResult = computed(() => {
    const cur = this.state.currencyRows();
    const a = cur.find((r) => r.id === this.state.convFrom());
    const b = cur.find((r) => r.id === this.state.convTo());
    if (!a || !b || !b.div) return null;
    return (Math.max(0, this.state.convAmount()) * a.div) / b.div;
  });

  protected readonly convIcons = computed(() => {
    const cur = this.state.currencyRows();
    return { from: cur.find((r) => r.id === this.state.convFrom())?.icon ?? '', to: cur.find((r) => r.id === this.state.convTo())?.icon ?? '' };
  });

  protected fixAmount(input: HTMLInputElement): void {
    if (this.state.convAmount() >= 0) return;
    this.state.convAmount.set(0);
    input.value = '0';
  }

  protected swapConv(): void {
    const a = this.state.convFrom();
    this.state.convFrom.set(this.state.convTo());
    this.state.convTo.set(a);
  }
}
