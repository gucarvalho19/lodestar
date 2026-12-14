import { ChangeDetectionStrategy, Component, Input, inject } from '@angular/core';
import type { MapInfo } from '../../parser/map-parser';
import { TPipe } from '../i18n/i18n';
import { MapInfoService } from '../map-check/map-info.service';
import { ItemInfoState } from './item-info.state';

@Component({
  selector: 'app-item-map-mods',
  host: { style: 'display: contents' },
  imports: [TPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './item-map-mods.component.html',
  styleUrl: './item-map-mods.component.scss',
})
export class ItemMapModsComponent {
  private maps = inject(MapInfoService);
  protected readonly state = inject(ItemInfoState);
  @Input({ required: true }) mp!: MapInfo;

  protected stars(n: number): string {
    return '★'.repeat(Math.max(0, Math.min(3, n)));
  }

  protected cycle(id: string): void {
    this.maps.cycleRank(id);
  }
}
