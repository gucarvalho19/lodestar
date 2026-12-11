import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { ConfigService } from '../background/config.service';
import { TPipe } from '../i18n/i18n';
import { IconComponent } from '../ui/icon.component';
import { SelectComponent } from '../ui/select.component';
import { MapInfoService } from './map-info.service';
import { MapsSearchResultComponent } from './maps-search-result.component';
import { MapsTradeComponent } from './maps-trade.component';
import { MapsState, SearchOpts } from './maps.state';

@Component({
  selector: 'app-maps-search',
  host: { style: 'display: contents' },
  imports: [TPipe, IconComponent, SelectComponent, MapsSearchResultComponent, MapsTradeComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './maps-search.component.html',
  styleUrls: ['./shared.scss', './maps-search.component.scss'],
})
export class MapsSearchComponent {
  protected readonly state = inject(MapsState);
  protected readonly maps = inject(MapInfoService);
  protected readonly cfg = inject(ConfigService);
  readonly mode = input<'regex' | 'trade'>('regex');

  protected range(n: number): number[] {
    return Array.from({ length: n }, (_, i) => i);
  }

  protected readonly avoidNames = computed(() => this.state.all().filter((m) => !m.prop && m.skulls >= this.state.sOpt().avoidSkulls).map((m) => m.label));

  protected readonly wantNames = computed(() => this.state.all().filter((m) => m.interest >= this.state.sOpt().minStars).map((m) => m.label));

  protected patchOpt(p: Partial<SearchOpts>): void {
    this.state.sOpt.update((o) => ({ ...o, ...p }));
  }
}
