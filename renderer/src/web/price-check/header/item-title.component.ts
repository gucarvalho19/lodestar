import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { TPipe } from '../../i18n/i18n';
import { GamePipe } from '../game-text.service';
import { PriceCheckState } from '../price-check.state';

// Search mode has no title: the category already names the item.
@Component({
  selector: 'app-item-title',
  imports: [TPipe, GamePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './item-title.component.html',
  styleUrl: './item-title.component.scss',
})
export class ItemTitleComponent {
  protected state = inject(PriceCheckState);

  protected readonly rarityClass = computed(() => 'r-' + (this.state.plan()?.rarity || 'normal').toLowerCase());

  protected headTitle(): string {
    return this.state.plan()?.title ?? '';
  }
}
