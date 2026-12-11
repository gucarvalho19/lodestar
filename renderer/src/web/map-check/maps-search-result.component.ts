import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { bridge } from '../background/bridge';
import { I18n, TPipe } from '../i18n/i18n';
import { IconComponent } from '../ui/icon.component';
import { MapInfoService } from './map-info.service';
import { SEARCH_LIMIT } from './map-regex';
import { MapsState } from './maps.state';

@Component({
  selector: 'app-maps-search-result',
  host: { style: 'display: contents' },
  imports: [TPipe, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './maps-search-result.component.html',
  styleUrls: ['./shared.scss', './maps-search-result.component.scss'],
})
export class MapsSearchResultComponent {
  protected maps = inject(MapInfoService);
  private i18n = inject(I18n);
  protected readonly state = inject(MapsState);

  protected readonly limit = SEARCH_LIMIT;

  protected modLabels(ids: string[]): string[] {
    return ids.map((id) => this.maps.label(id));
  }

  protected async copySearch(): Promise<void> {
    const s = this.state.search();
    if (!s.text) return;
    if (!(await bridge.clipboard.write(s.text).catch(() => false))) return;
    this.state.flash(this.i18n.t('regex.copied'));
  }
}
